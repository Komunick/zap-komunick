import { readTicketTimeout } from "../../helpers/TicketTimeout";
import { subMinutes } from "date-fns";
import { Op } from "sequelize";
import { Mutex } from "async-mutex";
import Contact from "../../models/Contact";
import Ticket from "../../models/Ticket";
import ShowTicketService from "./ShowTicketService";
import FindOrCreateATicketTrakingService from "./FindOrCreateATicketTrakingService";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import sequelize from "../../database";
import Whatsapp from "../../models/Whatsapp";
import Queue from "../../models/Queue";
import { incrementCounter } from "../CounterServices/IncrementCounter";
import AppError from "../../errors/AppError";
import { ACTIVE_TICKET_STATUSES } from "../../helpers/TicketPauseAndClose";
import User from "../../models/User";
import {
  resolveWalletAssignment,
  WalletAssignment
} from "../../helpers/WalletRules";

const createTicketMutex = new Mutex();

// Zap Komunick: client wallet (docs/PRD.md, RF-003)
const findWalletAssignment = async (
  contact: Contact,
  whatsappId: number,
  companyId: number,
  isGroup: boolean
): Promise<WalletAssignment | null> => {
  if (isGroup || !contact?.walletUserId) {
    return null;
  }

  const enabled =
    (await GetCompanySetting(companyId, "walletAutoAssign", "disabled")) ===
    "enabled";
  if (!enabled) {
    return null;
  }

  const [owner, whatsapp] = await Promise.all([
    User.findByPk(contact.walletUserId, {
      attributes: ["id", "companyId", "disabledAt"],
      include: [
        {
          model: Queue,
          as: "queues",
          attributes: ["id"],
          where: { companyId },
          required: false
        }
      ]
    }),
    Whatsapp.findOne({
      where: { id: whatsappId, companyId, channel: "whatsapp" },
      attributes: ["id"],
      include: [
        {
          model: Queue,
          as: "queues",
          attributes: ["id"],
          where: { companyId },
          required: false
        }
      ]
    })
  ]);

  return resolveWalletAssignment({
    enabled,
    isGroup,
    companyId,
    walletUserId: contact.walletUserId,
    ownerCompanyId: owner?.companyId ?? null,
    ownerDisabled: !!owner?.disabledAt,
    ownerQueueIds: (owner?.queues || []).map(queue => queue.id),
    connectionQueueIds: (whatsapp?.queues || []).map(queue => queue.id)
  });
};

type FindOrCreateTicketOptions = {
  groupContact?: Contact;
  incrementUnread?: boolean;
  doNotReopen?: boolean;
  findOnly?: boolean;
  queue?: Queue;
  inboundQueueIds?: readonly number[];
  /**
   * The message was sent from the company number (fromMe) to a single
   * contact. Without an active ticket it only goes to the history: it never
   * creates or reopens a ticket waiting for someone.
   */
  outgoing?: boolean;
};

type TicketResult = {
  ticket: Ticket;
  justCreated: boolean;
  queueRepaired: boolean;
  previousQueueId?: number | null;
  startInboundQueue: boolean;
};

const repairInboundQueue = async (
  ticket: Ticket,
  inboundQueueIds: readonly number[] | undefined,
  singleQueueId: number | null
): Promise<boolean> => {
  if (
    !inboundQueueIds ||
    inboundQueueIds.includes(ticket.queueId) ||
    (!ticket.queueId && !singleQueueId)
  ) {
    return false;
  }

  const owner =
    singleQueueId && ticket.userId
      ? await User.findOne({
          where: { id: ticket.userId, companyId: ticket.companyId },
          attributes: ["id", "profile"],
          include: [
            {
              model: Queue,
              as: "queues",
              where: { id: singleQueueId, companyId: ticket.companyId },
              attributes: ["id"],
              required: false
            }
          ]
        })
      : null;
  const ownerCanServeQueue =
    owner &&
    (owner.profile === "admin" ||
      owner.queues.some(queue => queue.id === singleQueueId));

  await ticket.update({
    queueId: singleQueueId,
    chatbot: false,
    queueOptionId: null,
    ...(ownerCanServeQueue ? {} : { userId: null, status: "pending" })
  });
  return true;
};

const internalFindOrCreateTicketService = async (
  contact: Contact,
  whatsappId: number,
  companyId: number,
  {
    groupContact,
    incrementUnread,
    doNotReopen,
    findOnly,
    queue,
    inboundQueueIds,
    outgoing
  }: FindOrCreateTicketOptions = {}
): Promise<TicketResult> => {
  let justCreated = false;
  const singleInboundQueueId =
    inboundQueueIds?.length === 1 ? inboundQueueIds[0] : null;
  const resolveTicket = async () => {
    // Defense in depth: a group contact must always belong to the same company
    // as the ticket being created. A cross-company group contact would leak
    // another company's contact into this company's ticket.
    if (groupContact && groupContact.companyId !== companyId) {
      throw new AppError("ERR_GROUP_CONTACT_COMPANY_MISMATCH", 400);
    }

    let ticket = await Ticket.findOne({
      where: {
        status: {
          [Op.or]: ACTIVE_TICKET_STATUSES
        },
        contactId: groupContact ? groupContact.id : contact.id,
        companyId,
        whatsappId
      },
      order: [["id", "DESC"]]
    });

    if (ticket && incrementUnread) {
      await ticket.increment("unreadMessages");
      ticket = await ticket.reload();
    }

    // Zap Komunick: a message sent from the company number by another app or
    // the phone (e.g. an automatic "closing this chat" message), to a client
    // with no active ticket, is kept in that client's history. Before, it
    // opened a pending ticket without sector that nobody but admins could
    // see, and it blocked "New ticket" for that client. When the ticket would
    // get a sector or a person (single-queue channel, client wallet), it is
    // still opened as before: the team sees it.
    let cachedWallet: WalletAssignment | null | undefined;
    const lookupWallet = async () => {
      if (cachedWallet === undefined)
        cachedWallet = await findWalletAssignment(
          contact,
          whatsappId,
          companyId,
          !!groupContact
        );
      return cachedWallet;
    };
    const outgoingWallet =
      outgoing && !ticket && !groupContact && !findOnly && !queue?.id
        ? await lookupWallet()
        : null;
    if (
      outgoing &&
      !ticket &&
      !groupContact &&
      !findOnly &&
      !queue?.id &&
      !outgoingWallet?.queueId &&
      !outgoingWallet?.userId
    ) {
      const kept =
        (await Ticket.findOne({
          where: { contactId: contact.id, companyId, whatsappId },
          order: [["id", "DESC"]]
        })) ??
        (await Ticket.create({
          contactId: contact.id,
          status: "closed",
          isGroup: false,
          unreadMessages: 0,
          whatsappId,
          queueId: null,
          userId: null,
          companyId
        }));
      return {
        ticket: await ShowTicketService(kept.id, companyId),
        justCreated: false,
        queueRepaired: false,
        startInboundQueue: false
      };
    }

    if (!ticket && groupContact) {
      ticket = await Ticket.findOne({
        where: {
          contactId: groupContact.id,
          companyId,
          whatsappId
        },
        order: [["updatedAt", "DESC"]]
      });

      if (ticket) {
        await ticket.update({
          status: "pending",
          userId: null,
          unreadMessages: incrementUnread
            ? ticket.unreadMessages + 1
            : ticket.unreadMessages,
          companyId
        });
        await FindOrCreateATicketTrakingService({
          ticketId: ticket.id,
          companyId,
          whatsappId: ticket.whatsappId,
          userId: ticket.userId
        });
      }
    }

    if (!doNotReopen && !ticket && !groupContact) {
      const reopenTimeout = await readTicketTimeout(
        companyId,
        "autoReopenTimeout"
      );
      if (reopenTimeout) {
        const wallet = await lookupWallet();
        ticket = await sequelize.transaction(async transaction => {
          // A competing process may have accepted or reopened the ticket
          // since the initial lookup. Never send an active ticket back to pending.
          const recent = await Ticket.findOne({
            where: {
              updatedAt: {
                [Op.between]: [
                  +subMinutes(new Date(), reopenTimeout),
                  +new Date()
                ]
              },
              contactId: contact.id,
              companyId,
              whatsappId
            },
            order: [["updatedAt", "DESC"]],
            transaction,
            lock: true
          });
          if (!recent) return null;
          if (recent.status !== "closed") {
            if (incrementUnread)
              await recent.increment("unreadMessages", { transaction });
            return recent;
          }
          await recent.update(
            {
              status: "pending",
              userId: wallet?.userId ?? null,
              ...(wallet?.queueId ? { queueId: wallet.queueId } : {}),
              unreadMessages: incrementUnread
                ? recent.unreadMessages + 1
                : recent.unreadMessages,
              companyId
            },
            { transaction }
          );
          await FindOrCreateATicketTrakingService({
            ticketId: recent.id,
            companyId,
            whatsappId: recent.whatsappId,
            userId: recent.userId,
            transaction
          });
          return recent;
        });
      }
    }

    let queueId = queue?.id ?? singleInboundQueueId;

    if (groupContact) {
      const whatsapp = await Whatsapp.findOne({
        where: { id: whatsappId, companyId },
        include: [
          {
            model: Queue,
            as: "queues",
            where: { companyId },
            required: false
          }
        ]
      });

      if (whatsapp?.queues.length === 1) {
        queueId = whatsapp.queues[0].id;
      }
    }

    if (findOnly && !ticket) {
      return {
        ticket: null,
        justCreated: false,
        queueRepaired: false,
        startInboundQueue: false
      };
    }

    const previousQueueId = ticket?.queueId;
    const queueRepaired = ticket
      ? await repairInboundQueue(ticket, inboundQueueIds, singleInboundQueueId)
      : false;

    if (!ticket) {
      const wallet = await lookupWallet();

      ticket = await Ticket.create({
        contactId: groupContact ? groupContact.id : contact.id,
        status: "pending",
        isGroup: !!groupContact,
        unreadMessages: incrementUnread ? 1 : 0,
        whatsappId,
        queueId: wallet?.queueId ?? queueId,
        userId: wallet?.userId ?? null,
        companyId
      });

      justCreated = true;

      await FindOrCreateATicketTrakingService({
        ticketId: ticket.id,
        companyId,
        whatsappId,
        userId: ticket.userId
      });
    }

    ticket = await ShowTicketService(ticket.id, companyId);

    return {
      ticket,
      justCreated,
      queueRepaired,
      ...(queueRepaired ? { previousQueueId } : {}),
      startInboundQueue:
        singleInboundQueueId !== null &&
        ticket.queueId === singleInboundQueueId &&
        (justCreated || queueRepaired) &&
        !ticket.userId
    };
  };

  const result = await resolveTicket();
  if (result.justCreated) {
    incrementCounter(companyId, "ticket-create");
  }

  return result;
};

const FindOrCreateTicketService = async (
  contact: Contact,
  whatsappId: number,
  companyId: number,
  options: FindOrCreateTicketOptions = {}
): Promise<TicketResult> => {
  const release = await createTicketMutex.acquire();

  try {
    return await internalFindOrCreateTicketService(
      contact,
      whatsappId,
      companyId,
      options
    );
  } finally {
    release();
  }
};

export default FindOrCreateTicketService;
