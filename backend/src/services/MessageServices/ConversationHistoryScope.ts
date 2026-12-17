import { Op, WhereOptions } from "sequelize";
import Ticket from "../../models/Ticket";
import { GetCompanySetting } from "../../helpers/CheckSettings";
import {
  recentWindowOf,
  parseRecentHistoryDays,
  RECENT_HISTORY_DAYS,
  DEFAULT_RECENT_HISTORY_DAYS,
  sectorHistoryFence,
  sectorHistoryOf
} from "../../helpers/HistoryVisibility";

// Zap Komunick: which messages belong to the conversation of a ticket for who
// is looking at it. One place for the list of the conversation
// (ListMessagesService) and the search inside it (SearchMessagesService), so
// that the search never finds what the list does not show.

interface Viewer {
  isAdmin: boolean;
  queueIds: number[];
}

export interface ConversationHistoryScope {
  contactTickets: Ticket[];
  ticketIds: number[];
  restrictHistory: boolean;
  // Client, office and sector fence shared by the page, its cursor and the
  // quoted/reply associations.
  fence: WhereOptions[];
}

// Reactions are not rows of the conversation: they come back as `replies` of
// the message they react to.
export const notReaction: WhereOptions = {
  mediaType: {
    [Op.or]: {
      [Op.ne]: "reactionMessage",
      [Op.is]: null
    }
  }
};

export const loadConversationHistoryScope = async (
  ticket: Ticket,
  viewer: Viewer,
  companyId: number
): Promise<ConversationHistoryScope> => {
  const restrictHistory =
    !viewer.isAdmin &&
    (await GetCompanySetting(companyId, "messageVisibility", "message")) ===
      "message";

  // Zap Komunick: the whole history of the client, not only this ticket
  // (docs/PRD.md, RF-017). A client who writes again after a resolved
  // conversation gets a new ticket; its old messages stay visible here.
  const contactTickets = await Ticket.findAll({
    where: { contactId: ticket.contactId, companyId },
    attributes: ["id", "queueId"]
  });
  const ticketIds = Array.from(
    new Set([ticket.id, ...contactTickets.map(t => t.id)])
  );

  const fence: WhereOptions[] = [
    { ticketId: { [Op.in]: ticketIds } },
    { companyId }
  ];

  if (restrictHistory) {
    // The tickets that are in a sector of the attendant now, whole; of the
    // ones that left, what was in the conversation up to the last message of
    // their sector; and the recent conversations of the client, from any
    // sector (helpers/HistoryVisibility).
    const recentDays = parseRecentHistoryDays(
      await GetCompanySetting(
        companyId,
        RECENT_HISTORY_DAYS,
        String(DEFAULT_RECENT_HISTORY_DAYS)
      )
    );
    fence.push(
      sectorHistoryFence(
        ticket.id,
        viewer.queueIds,
        await sectorHistoryOf(
          contactTickets,
          companyId,
          viewer.queueIds,
          ticket.id
        ),
        await recentWindowOf(ticket, companyId, recentDays)
      )
    );
  }

  return { contactTickets, ticketIds, restrictHistory, fence };
};
