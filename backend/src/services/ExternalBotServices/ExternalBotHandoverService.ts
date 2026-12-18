import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import {
  externalBotIncoming,
  externalBotPendingText,
  isExternalBotActive
} from "../../helpers/ExternalBotRules";
import { TRANSFER_NOTE_TYPE } from "../../helpers/TransferNote";
import ExternalBot from "../../models/ExternalBot";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import { logger } from "../../utils/logger";
import AuthorizeTicketContextService, {
  ContextActor
} from "../TicketServices/AuthorizeTicketContextService";
import ShowTicketService from "../TicketServices/ShowTicketService";
import { websocketUpdateTicket } from "../TicketServices/UpdateTicketService";
import {
  clearExternalBotOptions,
  notifyExternalBot,
  notifyExternalBotLeave
} from "./ExternalBotEvents";

// Zap Komunick: the attendant hands an accepted ticket to the external robot
// and takes it back (docs/PRD.md, RF-037, KOM-540). The ticket stays with the
// attendant and in its sector the whole time; only who answers changes.

const loadTicket = async (
  ticketId: string | number,
  actor: ContextActor
): Promise<{ ticket: Ticket; isHolder: boolean }> => {
  const { viewer } = await AuthorizeTicketContextService(ticketId, actor);
  const ticket = await ShowTicketService(ticketId, actor.companyId);
  return {
    ticket,
    isHolder: viewer.isAdmin || ticket.userId === Number(actor.userId)
  };
};

const requireAccepted = (ticket: Ticket, isHolder: boolean): void => {
  if (!isHolder) throw new AppError("ERR_FORBIDDEN", 403);
  if (ticket.status !== "open") {
    throw new AppError("ERR_EXTERNAL_BOT_TICKET_NOT_OPEN", 409);
  }
};

const robotCanAnswer = async (ticket: Ticket): Promise<boolean> => {
  if (ticket.isGroup || ticket.contact?.disableBot) return false;
  return isExternalBotActive(
    await ExternalBot.findOne({
      where: { companyId: ticket.companyId, whatsappId: ticket.whatsappId },
      attributes: ["url", "keyHash", "keyEncrypted"]
    })
  );
};

/** Whether the screen offers the button. */
export const showExternalBotHandover = async (
  ticketId: string | number,
  actor: ContextActor
): Promise<{ available: boolean }> => {
  const { ticket, isHolder } = await loadTicket(ticketId, actor);
  return { available: isHolder && (await robotCanAnswer(ticket)) };
};

/** The client's last message goes to the robot when nobody answered it. */
const sendPendingMessage = async (ticket: Ticket): Promise<void> => {
  const last = await Message.findOne({
    where: {
      ticketId: ticket.id,
      companyId: ticket.companyId,
      mediaType: {
        [Op.or]: [
          { [Op.is]: null },
          { [Op.notIn]: [TRANSFER_NOTE_TYPE, "reactionMessage"] }
        ]
      }
    },
    order: [["createdAt", "DESC"]]
  });
  const text = externalBotPendingText(last);
  if (!text) return;
  await notifyExternalBot(ticket, "mensagem", {
    id: last.id,
    ...externalBotIncoming("conversation", text, [])
  });
};

export const handOverToExternalBot = async (
  ticketId: string | number,
  actor: ContextActor
): Promise<Ticket> => {
  const { ticket, isHolder } = await loadTicket(ticketId, actor);
  requireAccepted(ticket, isHolder);
  if (!(await robotCanAnswer(ticket))) {
    throw new AppError("ERR_EXTERNAL_BOT_NOT_AVAILABLE", 409);
  }

  const alreadyWithRobot = ticket.externalBot;
  // a transfer or a close between the read and this point wins
  const [handed] = await Ticket.update(
    { externalBot: true, externalBotHandover: true },
    {
      where: {
        id: ticket.id,
        companyId: ticket.companyId,
        status: "open",
        userId: ticket.userId
      }
    }
  );
  if (!handed) throw new AppError("ERR_EXTERNAL_BOT_TICKET_NOT_OPEN", 409);

  if (!alreadyWithRobot) {
    try {
      await clearExternalBotOptions(ticket.id);
      await sendPendingMessage(ticket);
    } catch (err) {
      logger.error(
        { ticketId: ticket.id, message: (err as Error)?.message },
        "External robot: could not hand the ticket over"
      );
      await Ticket.update(
        { externalBot: false, externalBotHandover: false },
        { where: { id: ticket.id, externalBot: true } }
      );
      throw new AppError("ERR_EXTERNAL_BOT_HANDOVER_FAILED", 503);
    }
  }

  const updated = await ShowTicketService(ticket.id, ticket.companyId);
  await websocketUpdateTicket(updated);
  return updated;
};

export const takeBackFromExternalBot = async (
  ticketId: string | number,
  actor: ContextActor
): Promise<Ticket> => {
  const { ticket, isHolder } = await loadTicket(ticketId, actor);
  requireAccepted(ticket, isHolder);

  const [taken] = await Ticket.update(
    { externalBot: false, externalBotHandover: false },
    {
      where: { id: ticket.id, companyId: ticket.companyId, externalBot: true }
    }
  );
  if (taken) await notifyExternalBotLeave(ticket, "atendimento_assumido");

  const updated = await ShowTicketService(ticket.id, ticket.companyId);
  await websocketUpdateTicket(updated);
  return updated;
};
