import type Message from "../../models/Message";
import { Op } from "sequelize";
import Ticket from "../../models/Ticket";
import TicketTraking from "../../models/TicketTraking";
import { logger } from "../../utils/logger";

// A cycle starts before its first message. New incoming messages and duplicate
// deliveries must not restart the clock used by the historical SLA.
async function recordFirstInbound(ticket: Ticket, at: Date) {
  if (ticket.isGroup) return;
  try {
    await TicketTraking.update(
      { firstInboundAt: at },
      {
        where: {
          companyId: ticket.companyId,
          ticketId: ticket.id,
          createdAt: { [Op.lte]: at },
          finishedAt: null,
          expired: false,
          firstInboundAt: null
        },
        silent: true
      }
    );
  } catch (error) {
    logger.warn(
      { ticketId: ticket.id, message: error?.message },
      "Could not record first inbound time"
    );
  }
}

// Outgoing messages can be automatic. Only the manual send path confirms
// that a human has answered. Reactions do not open a new wait.
export async function recordIncomingWait(message: Message) {
  const { ticket } = message;
  if (
    message.mediaType === "reactionMessage" ||
    message.mediaType === "transferNote"
  )
    return;
  if (!message.fromMe && !ticket.unansweredSince) {
    const at = message.createdAt || new Date();
    await ticket.update({ unansweredSince: at });
    await recordFirstInbound(ticket, at);
  } else if (
    ticket.isGroup &&
    message.fromMe &&
    ticket.status === "open" &&
    ticket.unansweredSince
  ) {
    // The report excludes groups. Preserve their original readout.
    await ticket.update({ unansweredSince: null });
  }
}

// Only called after an authenticated manual send succeeds. In particular,
// fromMe can also mean a bot, a schedule, an acceptance or a transfer.
export async function recordHumanResponse(
  ticket: Ticket,
  at = new Date()
): Promise<boolean> {
  if (ticket.isGroup || ticket.status !== "open") return false;
  try {
    return await Ticket.sequelize.transaction(async transaction => {
      const [cleared] = await Ticket.update(
        { unansweredSince: null },
        {
          where: {
            id: ticket.id,
            companyId: ticket.companyId,
            status: "open",
            unansweredSince: { [Op.lte]: at }
          },
          transaction,
          silent: true
        }
      );
      await TicketTraking.update(
        { firstHumanResponseAt: at },
        {
          where: {
            companyId: ticket.companyId,
            ticketId: ticket.id,
            finishedAt: null,
            expired: false,
            firstInboundAt: { [Op.lte]: at },
            firstHumanResponseAt: null
          },
          transaction,
          silent: true
        }
      );
      return cleared === 1;
    });
  } catch (error) {
    // Never invite a duplicate send because the report could not be updated.
    logger.warn(
      { ticketId: ticket.id, message: error?.message },
      "Could not record first human reply"
    );
    return false;
  }
}
