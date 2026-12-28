import { randomBytes } from "crypto";
import AppError from "../../errors/AppError";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import formatBody from "../../helpers/Mustache";
import {
  externalBotForwardOutOfHours,
  formatExternalBotText,
  parseExternalBotClose,
  parseExternalBotForward,
  parseExternalBotReply
} from "../../helpers/ExternalBotRules";
import { noteBody, TRANSFER_NOTE_TYPE } from "../../helpers/TransferNote";
import {
  OFFICIAL_WINDOW_CLOSED,
  officialInteractive
} from "../../helpers/WhatsappOfficialRules";
import Contact from "../../models/Contact";
import Message from "../../models/Message";
import Queue from "../../models/Queue";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import { logger } from "../../utils/logger";
import VerifyCurrentSchedule from "../CompanyService/VerifyCurrentSchedule";
import { websocketCreateMessage } from "../MessageServices/CreateMessageService";
import ShowTicketService from "../TicketServices/ShowTicketService";
import UpdateTicketService from "../TicketServices/UpdateTicketService";
import { _t } from "../TranslationServices/i18nService";
import { getJidOf } from "../WbotServices/getJidOf";
import {
  rememberOutOfHoursMessage,
  verifyMessage
} from "../WbotServices/wbotMessageListener";
import ShowWhatsAppService from "../WhatsappService/ShowWhatsAppService";
import {
  clearExternalBotOptions,
  saveExternalBotOptions
} from "./ExternalBotEvents";

// Zap Komunick: what the external robot does through /api/robo (docs/PRD.md,
// RF-037). The robot only reaches tickets of its own connection that are with
// it; everything it sends is stored with the "Robô" mark.

export interface ExternalBotContext {
  companyId: number;
  whatsappId: number;
}

const loadTicket = async (
  context: ExternalBotContext,
  ticketId: unknown
): Promise<Ticket> => {
  const id = Number(ticketId);
  const found =
    Number.isSafeInteger(id) && id > 0
      ? await Ticket.findOne({
          where: {
            id,
            companyId: context.companyId,
            whatsappId: context.whatsappId
          },
          attributes: ["id", "externalBot"]
        })
      : null;
  if (!found) throw new AppError("ERR_EXTERNAL_BOT_TICKET_NOT_FOUND", 404);
  if (!found.externalBot) {
    throw new AppError("ERR_EXTERNAL_BOT_NOT_WITH_ROBOT", 409);
  }
  return ShowTicketService(id, context.companyId);
};

/** The ticket leaves the robot; only one call wins (forward or close). */
const claim = async (ticket: Ticket, changes: object = {}): Promise<void> => {
  const [claimed] = await Ticket.update(
    { externalBot: false, ...changes },
    { where: { id: ticket.id, externalBot: true } }
  );
  if (!claimed) throw new AppError("ERR_EXTERNAL_BOT_NOT_WITH_ROBOT", 409);
  await clearExternalBotOptions(ticket.id);
};

const sendText = async (
  ticket: Ticket,
  text: string,
  {
    robot = true,
    interactive = null
  }: { robot?: boolean; interactive?: Record<string, unknown> | null } = {}
): Promise<Message> => {
  const connection = await Whatsapp.findByPk(ticket.whatsappId, {
    attributes: ["id", "status", "official"]
  });
  if (connection?.status !== "CONNECTED") {
    throw new AppError("ERR_EXTERNAL_BOT_CHANNEL_OFFLINE", 503);
  }
  const wbot = await GetTicketWbot(ticket);
  // the invisible mark keeps the echo of this message out of the listener,
  // as with the other automatic messages
  // the official channel shows the options as buttons or a list (RF-036);
  // the history keeps the numbered text
  const content =
    connection.official && interactive
      ? { text: `‎${text}`, officialInteractive: interactive }
      : { text: `‎${text}` };
  let sent: Awaited<ReturnType<typeof wbot.sendMessage>>;
  try {
    sent = await wbot.sendMessage(getJidOf(ticket), content);
  } catch (err) {
    // official channel, 24 hours after the client's last message
    if (err instanceof AppError && err.message === OFFICIAL_WINDOW_CLOSED) {
      throw new AppError("ERR_EXTERNAL_BOT_WINDOW_CLOSED", 423);
    }
    throw err;
  }
  wbot.cacheMessage?.(sent);
  const message = await verifyMessage(sent, ticket, ticket.contact, {
    skipWebsocket: true
  });
  if (robot) await message.update({ externalBot: true });
  await websocketCreateMessage(message);
  return message;
};

/** The last words of the robot: a failure does not stop the change. */
const sendLastWords = async (ticket: Ticket, text?: string): Promise<void> => {
  if (!text) return;
  try {
    await sendText(ticket, text);
  } catch (err) {
    logger.warn(
      { ticketId: ticket.id, message: (err as Error)?.message },
      "External robot: the last message did not go out"
    );
  }
};

export const replyAsExternalBot = async (
  context: ExternalBotContext,
  ticketId: unknown,
  body: unknown
): Promise<{ id: string }> => {
  const reply = parseExternalBotReply(body);
  const ticket = await loadTicket(context, ticketId);
  if (reply.options.length) {
    await saveExternalBotOptions(ticket.id, reply.options);
  }
  // channels without buttons: the options go as numbered lines
  const interactive = officialInteractive(
    reply.text,
    reply.options,
    reply.listLabel || _t("See options", ticket)
  );
  const message = await sendText(
    ticket,
    formatExternalBotText(reply.text, reply.options),
    { interactive }
  );
  return { id: message.id };
};

const createRobotNote = async (
  ticket: Ticket,
  summary: string,
  queue: { id: number; name: string }
): Promise<void> => {
  const id = `ZKNOTE${randomBytes(12).toString("hex").toUpperCase()}`;
  await Message.create({
    id,
    ticketId: ticket.id,
    contactId: ticket.contactId,
    companyId: ticket.companyId,
    queueId: queue.id,
    fromMe: true,
    read: true,
    ack: 0,
    channel: ticket.channel || "whatsapp",
    mediaType: TRANSFER_NOTE_TYPE,
    externalBot: true,
    body: noteBody(summary, []),
    dataJson: JSON.stringify({
      transferNote: {
        note: summary,
        quotes: [],
        author: null,
        robot: true,
        from: { queue: null, user: null },
        to: { queue, user: null }
      }
    })
  } as never);
  const note = await Message.findByPk(id, {
    include: [
      "contact",
      {
        model: Ticket,
        as: "ticket",
        include: [
          { model: Contact, as: "contact", include: ["tags", "extraInfo"] },
          "queue",
          "tags",
          "user",
          { model: Whatsapp, as: "whatsapp", attributes: ["name", "id"] }
        ]
      }
    ]
  });
  await websocketCreateMessage(note);
};

/** Hours per sector: is the sector outside its hours right now? */
const sectorClosed = async (
  ticket: Ticket,
  queueId: number
): Promise<boolean> => {
  try {
    const scheduleType = await GetCompanySetting(
      ticket.companyId,
      "scheduleType",
      "disabled"
    );
    const schedule =
      scheduleType === "queue"
        ? await VerifyCurrentSchedule(ticket.companyId, queueId)
        : null;
    return externalBotForwardOutOfHours(scheduleType, schedule);
  } catch (err) {
    // without the hours the forward goes on as usual
    logger.warn(
      { ticketId: ticket.id, message: (err as Error)?.message },
      "External robot: could not read the sector hours"
    );
    return false;
  }
};

/** The sector's own out-of-hours message, as when the client picks it. */
const sendOutOfHours = async (
  ticket: Ticket,
  queueId: number
): Promise<void> => {
  try {
    const queue = await Queue.findOne({
      where: { id: queueId, companyId: ticket.companyId },
      attributes: ["id", "outOfHoursMessage"]
    });
    const text =
      queue?.outOfHoursMessage?.trim() ||
      _t("We are out of office hours right now", ticket);
    await sendText(ticket, formatBody(text, ticket), { robot: false });
    rememberOutOfHoursMessage(ticket.id);
  } catch (err) {
    logger.warn(
      { ticketId: ticket.id, message: (err as Error)?.message },
      "External robot: the out-of-hours message did not go out"
    );
  }
};

export const forwardFromExternalBot = async (
  context: ExternalBotContext,
  ticketId: unknown,
  body: unknown
): Promise<void> => {
  const ticket = await loadTicket(context, ticketId);
  const whatsapp = await ShowWhatsAppService(ticket.whatsappId, {
    companyId: ticket.companyId
  });
  const queues = whatsapp?.queues || [];
  const data = parseExternalBotForward(
    body,
    queues.map(queue => queue.id)
  );
  const queue = queues.find(item => item.id === data.queueId);

  // the SLA clock starts when the robot hands the client over
  await claim(ticket, { unansweredSince: new Date() });
  await sendLastWords(ticket, data.message);
  // hours per sector: a closed sector answers with its out-of-hours message
  // and the ticket gets the out-of-hours status, as in the menu
  const closed = await sectorClosed(ticket, data.queueId);
  if (closed) await sendOutOfHours(ticket, data.queueId);
  const status = closed
    ? await GetCompanySetting(ticket.companyId, "outOfHoursAction", "pending")
    : "pending";
  // the robot already said goodbye: no greeting or sub-menu of the sector
  await UpdateTicketService({
    // a ticket handed over by an attendant leaves them (KOM-540)
    ticketData: {
      queueId: data.queueId,
      status,
      ...(ticket.userId ? { userId: null } : {})
    },
    ticketId: ticket.id,
    companyId: ticket.companyId,
    dontRunChatbot: true
  });
  await createRobotNote(ticket, data.summary, {
    id: queue.id,
    name: queue.name
  });
};

export const closeFromExternalBot = async (
  context: ExternalBotContext,
  ticketId: unknown,
  body: unknown
): Promise<void> => {
  const data = parseExternalBotClose(body);
  const ticket = await loadTicket(context, ticketId);
  await claim(ticket);
  await sendLastWords(ticket, data.message);
  // no close reason and no completion message: the robot said goodbye
  await UpdateTicketService({
    ticketData: { status: "closed", justClose: true },
    ticketId: ticket.id,
    companyId: ticket.companyId
  });
};
