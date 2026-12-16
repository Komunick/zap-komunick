import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import normalizePhone from "../../helpers/NormalizePhone";
import {
  OFFICIAL_WINDOW_CLOSED,
  officialWindowClosesAt,
  officialWindowOpen
} from "../../helpers/WhatsappOfficialRules";
import Contact from "../../models/Contact";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";

// Zap Komunick: the 24-hour window of the official channel (RF-036). Free
// text only goes out up to 24 hours after the client's last message on the
// same channel; templates come in a later change.

/** Last message of the client on this channel, in any of its tickets. */
export const lastOfficialInbound = async (
  companyId: number,
  whatsappId: number,
  contactIds: number[]
): Promise<Date | null> => {
  if (!contactIds.length) return null;
  const last = await Message.findOne({
    attributes: ["createdAt"],
    where: { companyId, contactId: { [Op.in]: contactIds }, fromMe: false },
    include: [
      {
        model: Ticket,
        as: "ticket",
        attributes: [],
        where: { whatsappId },
        required: true
      }
    ],
    order: [["createdAt", "DESC"]]
  });
  return last?.createdAt || null;
};

/** The contacts of a number, with or without the ninth digit. */
const contactIdsOf = async (
  companyId: number,
  digits: string
): Promise<number[]> => {
  const { phone, wphone } = normalizePhone(digits);
  const contacts = await Contact.findAll({
    attributes: ["id"],
    where: {
      companyId,
      isGroup: false,
      number: { [Op.in]: [...new Set([digits, phone, wphone])] }
    }
  });
  return contacts.map(contact => contact.id);
};

export const assertOfficialWindow = async (
  companyId: number,
  whatsappId: number,
  digits: string
): Promise<void> => {
  const last = await lastOfficialInbound(
    companyId,
    whatsappId,
    await contactIdsOf(companyId, digits)
  );
  if (!officialWindowOpen(last)) {
    throw new AppError(OFFICIAL_WINDOW_CLOSED, 400);
  }
};

export interface OfficialWindowState {
  official: boolean;
  open: boolean;
  closesAt: Date | null;
}

/** For the reply field of a ticket. */
export const officialWindowOfTicket = async (
  companyId: number,
  ticketId: number
): Promise<OfficialWindowState> => {
  const ticket = await Ticket.findOne({
    where: { id: ticketId, companyId },
    attributes: ["id", "contactId", "whatsappId"],
    include: [{ association: "whatsapp", attributes: ["id", "official"] }]
  });
  if (!ticket) throw new AppError("ERR_NO_TICKET_FOUND", 404);
  if (!ticket.whatsapp?.official) {
    return { official: false, open: true, closesAt: null };
  }
  const last = await lastOfficialInbound(companyId, ticket.whatsappId, [
    ticket.contactId
  ]);
  return {
    official: true,
    open: officialWindowOpen(last),
    closesAt: officialWindowClosesAt(last)
  };
};
