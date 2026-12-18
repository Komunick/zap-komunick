import {
  externalBotIncoming,
  isExternalBotActive,
  shouldExternalBotHandle
} from "../../helpers/ExternalBotRules";
import Contact from "../../models/Contact";
import ExternalBot from "../../models/ExternalBot";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import { websocketUpdateTicket } from "../TicketServices/UpdateTicketService";
import {
  clearExternalBotOptions,
  notifyExternalBot,
  readExternalBotOptions
} from "./ExternalBotEvents";

// Zap Komunick: a message of the client reaches the external robot of the
// connection instead of the sector menu (docs/PRD.md, RF-037).

interface Request {
  ticket: Ticket;
  contact: Contact;
  whatsapp: Whatsapp;
  isGroup: boolean;
  fromMe: boolean;
  messageId: string;
  msgType: string;
  body: string;
  /** button or list row picked on the official channel */
  selectedOptionId?: string | null;
}

/** true when the robot took the message and the menu must not run. */
const HandleExternalBotMessage = async ({
  ticket,
  contact,
  whatsapp,
  isGroup,
  fromMe,
  messageId,
  msgType,
  body,
  selectedOptionId
}: Request): Promise<boolean> => {
  const input = {
    isGroup,
    fromMe,
    disableBot: !!contact.disableBot,
    status: ticket.status,
    queueId: ticket.queueId,
    userId: ticket.userId,
    externalBot: ticket.externalBot,
    handover: ticket.externalBotHandover,
    chatbot: ticket.chatbot,
    generalTriageStartedAt: ticket.generalTriageStartedAt
  };
  // only a ticket the robot could take with the widest scope costs a query
  // for the robot
  const bot = shouldExternalBotHandle({
    ...input,
    botActive: true,
    scope: "all"
  })
    ? await ExternalBot.findOne({
        where: { companyId: ticket.companyId, whatsappId: whatsapp.id },
        attributes: ["url", "keyHash", "keyEncrypted", "scope"]
      })
    : null;
  const handle = shouldExternalBotHandle({
    ...input,
    botActive: isExternalBotActive(bot),
    scope: bot?.scope
  });

  if (!handle) {
    // the robot was turned off while it had the ticket: the flow of today
    // takes over and the mark goes away
    if (ticket.externalBot) {
      await ticket.update({ externalBot: false });
      await clearExternalBotOptions(ticket.id);
    }
    return false;
  }

  const taken = !ticket.externalBot;
  if (taken) {
    await ticket.update({
      externalBot: true,
      externalBotHandover: false,
      chatbot: false,
      generalTriageStartedAt: null
    });
  }

  try {
    const options = await readExternalBotOptions(ticket.id);
    await notifyExternalBot(ticket, "mensagem", {
      id: messageId,
      ...externalBotIncoming(msgType, body, options, selectedOptionId)
    });
  } catch (err) {
    // the message did not reach the queue: the menu answers this one
    if (taken) await ticket.update({ externalBot: false });
    throw err;
  }

  if (taken) await websocketUpdateTicket(ticket);
  return true;
};

export default HandleExternalBotMessage;
