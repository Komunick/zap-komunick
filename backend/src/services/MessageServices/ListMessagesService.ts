import { Op, WhereOptions } from "sequelize";
import AppError from "../../errors/AppError";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import ShowTicketService from "../TicketServices/ShowTicketService";
import Queue from "../../models/Queue";
import AuthorizeTicketContextService from "../TicketServices/AuthorizeTicketContextService";
import Contact from "../../models/Contact";
import User from "../../models/User";
import Whatsapp from "../../models/Whatsapp";
import {
  HistoryTicketSummary,
  summarizeHistoryTicket
} from "../../helpers/HistoryTickets";
import {
  loadConversationHistoryScope,
  notReaction
} from "./ConversationHistoryScope";

interface Request {
  ticketId: string;
  companyId: number;
  nextId?: string;
  userId: string | number;
  minUpdatedAt?: string;
  // Zap Komunick (RF-041): a page around one message (a search result), and
  // the messages that come after one, to walk from there back to the present
  around?: MessageCursor;
  after?: MessageCursor;
}

// Message has the composite primary key (ticketId, id)
export interface MessageCursor {
  id: string;
  ticketId: number;
}

interface Response {
  messages: Message[];
  ticket: Ticket;
  count: number | null;
  hasMore: boolean;
  nextId: string | null;
  // only for `around` and `after`: where the next newer page starts
  newerCursor: MessageCursor | null;
  // Zap Komunick: context of the client history (RF-017, RF-027)
  hiddenHistory: number;
  historyTickets: HistoryTicketEntry[];
}

// `canOpen`: whether the viewer may open that ticket. The history may show
// messages of a ticket that is now in another sector (helpers/
// HistoryVisibility); editing, deleting, reacting and forwarding are decided
// by the ticket of the message and would be refused there, so the screen only
// offers them where they can work.
export type HistoryTicketEntry = HistoryTicketSummary & { canOpen: boolean };

const ListMessagesService = async ({
  nextId,
  ticketId,
  companyId,
  userId,
  minUpdatedAt,
  around,
  after
}: Request): Promise<Response> => {
  const { viewer } = await AuthorizeTicketContextService(ticketId, {
    userId,
    companyId
  });
  const queues = viewer.queueIds;
  const ticket = await ShowTicketService(ticketId, companyId);

  if (!ticket) {
    throw new AppError("ERR_NO_TICKET_FOUND", 404);
  }

  const limit = 100;
  const aroundLimit = 50;
  const { contactTickets, ticketIds, restrictHistory, fence } =
    await loadConversationHistoryScope(ticket, viewer, companyId);

  const conditions: WhereOptions[] = [...fence, notReaction];
  // Keep this copy free of pagination predicates for the cursor lookup.
  const contextConditions = [...conditions];

  if (minUpdatedAt) {
    const parsedMinUpdatedAt = new Date(minUpdatedAt);

    if (Number.isNaN(parsedMinUpdatedAt.getTime())) {
      throw new AppError("ERR_INVALID_MIN_UPDATED_AT", 400);
    }

    conditions.push({ updatedAt: { [Op.gte]: parsedMinUpdatedAt } });
  } else if (nextId) {
    const cursorMessage = await Message.findOne({
      where: {
        [Op.and]: [...contextConditions, { id: nextId }]
      },
      attributes: ["id", "createdAt"]
    });

    if (!cursorMessage) {
      throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
    }

    conditions.push({ createdAt: { [Op.lt]: cursorMessage.createdAt } });
  }

  const findPage = (
    where: WhereOptions[],
    direction: "ASC" | "DESC",
    pageLimit: number
  ) =>
    Message.findAll({
      where: { [Op.and]: where },
      limit: pageLimit,
      include: [
        {
          model: Contact,
          as: "contact",
          where: { companyId },
          required: false
        },
        {
          model: Message,
          as: "quotedMsg",
          include: [
            {
              model: Contact,
              as: "contact",
              where: { companyId },
              required: false
            }
          ],
          where: { [Op.and]: fence },
          required: false
        },
        {
          model: Message,
          as: "replies",
          // Zap Komunick: the page excludes reactions; the replies must not, or
          // the client's reactions never reach the message they belong to.
          where: { [Op.and]: fence },
          include: [
            {
              model: Contact,
              as: "contact",
              where: { companyId },
              required: false
            }
          ],
          required: false
        },
        {
          model: Queue,
          as: "queue"
        }
      ],
      order: [["createdAt", direction]]
    });

  // newest first, as the conversation pages have always been read
  let visibleMessages: Message[];
  let hasMore = false;
  let hasNewer = false;

  if (around || after) {
    const { id, ticketId: cursorTicketId } = around || after;
    const cursorMessage = await Message.findOne({
      where: {
        [Op.and]: [...contextConditions, { id, ticketId: cursorTicketId }]
      },
      attributes: ["id", "createdAt"]
    });

    if (!cursorMessage) {
      throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
    }

    // The database keeps microseconds and a JavaScript date, milliseconds:
    // the whole millisecond of the cursor stays on one side, so that neither
    // the message itself nor a neighbour falls between two pages.
    const instant = new Date(cursorMessage.createdAt).getTime();
    if (around) {
      const edge = new Date(instant + 1);
      const [older, newer] = await Promise.all([
        findPage(
          [...contextConditions, { createdAt: { [Op.lt]: edge } }],
          "DESC",
          aroundLimit + 1
        ),
        findPage(
          [...contextConditions, { createdAt: { [Op.gte]: edge } }],
          "ASC",
          aroundLimit + 1
        )
      ]);
      hasMore = older.length > aroundLimit;
      hasNewer = newer.length > aroundLimit;
      visibleMessages = [
        ...newer.slice(0, aroundLimit).reverse(),
        ...older.slice(0, aroundLimit)
      ];
    } else {
      // starts on the cursor itself; the screen drops what it already has
      const newer = await findPage(
        [...contextConditions, { createdAt: { [Op.gte]: new Date(instant) } }],
        "ASC",
        limit + 1
      );
      hasNewer = newer.length > limit;
      visibleMessages = newer.slice(0, limit).reverse();
    }
  } else {
    const messages = await findPage(conditions, "DESC", limit + 1);
    hasMore = messages.length > limit;
    visibleMessages = hasMore ? messages.slice(0, limit) : messages;
  }

  const oldestMessage = visibleMessages[visibleMessages.length - 1];
  const newestMessage = visibleMessages[0];

  // Zap Komunick: when the sector rule hides part of the client history, say
  // how much, so the team knows it exists and who can open it (RF-027).
  let hiddenHistory = 0;
  if (restrictHistory && !nextId && !minUpdatedAt && !around && !after) {
    const [total, visible] = await Promise.all([
      Message.count({
        where: {
          [Op.and]: [
            { ticketId: { [Op.in]: ticketIds } },
            { companyId },
            notReaction
          ]
        }
      }),
      Message.count({ where: { [Op.and]: contextConditions } })
    ]);
    hiddenHistory = Math.max(0, total - visible);
  }

  // Zap Komunick: when, where and through which channel each ticket of the
  // page happened, for the dividers of the history (RF-027).
  const pageTicketIds = Array.from(
    new Set(visibleMessages.map(message => message.ticketId))
  );
  const sectorOf = new Map(contactTickets.map(t => [t.id, t.queueId]));
  const canOpen = (id: number): boolean => {
    if (viewer.isAdmin || id === ticket.id) return true;
    const queueId = sectorOf.get(id);
    return (
      queueId !== null && queueId !== undefined && queues.includes(queueId)
    );
  };
  const historyTickets: HistoryTicketEntry[] = pageTicketIds.length
    ? (
        await Ticket.findAll({
          where: { id: { [Op.in]: pageTicketIds }, companyId },
          attributes: ["id", "status", "createdAt", "updatedAt"],
          include: [
            { model: Queue, as: "queue", attributes: ["id", "name", "color"] },
            {
              model: Whatsapp,
              as: "whatsapp",
              attributes: ["id", "name", "status"]
            },
            { model: User, as: "user", attributes: ["id", "name"] }
          ]
        })
      ).map(row => ({
        ...summarizeHistoryTicket(row),
        canOpen: canOpen(row.id)
      }))
    : [];

  return {
    messages: visibleMessages.reverse(),
    ticket,
    count: null,
    hasMore,
    nextId: hasMore && oldestMessage ? oldestMessage.id : null,
    newerCursor:
      hasNewer && newestMessage
        ? { id: newestMessage.id, ticketId: newestMessage.ticketId }
        : null,
    hiddenHistory,
    historyTickets
  };
};

export default ListMessagesService;
