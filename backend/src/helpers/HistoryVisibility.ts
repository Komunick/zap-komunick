import { col, fn, Op, WhereOptions } from "sequelize";
import Message from "../models/Message";
import Ticket from "../models/Ticket";
import { GetCompanySetting } from "./CheckSettings";

// Zap Komunick: which messages of the OTHER tickets of a client an attendant
// may read when the office keeps "Histórico do cliente para atendentes" in
// "Só dos setores do atendente" (`messageVisibility` = "message"; docs/PRD.md,
// RF-017 and RF-027). One rule for the conversation, its cursor, quotes and
// replies, the files of the ticket and a message opened by id through
// AuthorizeMessageContextService. (The quotes of a transfer note do not come
// here: they are bound to the ticket being transferred.)
//
// IN THE HISTORY, AN ATTENDANT READS THE MESSAGES THEIR SECTOR MAY READ OR
// ALREADY READ, AND NO MESSAGE THAT CAME AFTER THE SECTOR LEFT, SAVE THE
// RECENT CONVERSATIONS OF THE CLIENT (4).
//
// 1. A ticket that is, now, in a sector of the attendant: all of it, exactly
//    as they would by opening it (whoever may open a ticket reads it whole).
// 2. A ticket that left their sector (transferred to another one, or left
//    without a sector): everything that was already in the conversation up to
//    the last message exchanged in their sector. The sector of a message is
//    the one written on it (`Messages.queueId`: the sector the ticket was in
//    when the message was exchanged), so a message of their sector proves the
//    ticket was theirs at that moment, with everything said before it in
//    view, whatever sector those earlier messages carry (the client who
//    wrote to Financeiro before being handed to Fiscal). What the next sector
//    exchanges afterwards is later than that message and stays out.
// 3. A ticket their sector never exchanged a message in, and that is not in
//    their sector now: nothing.
//
// Reported on 26/11/2026: the history used to follow only where the ticket is
// NOW, so transferring a client took away from the attendant the conversation
// they had just had.
//
// 4. RECENT CONVERSATIONS, FROM ANY SECTOR. Whoever may open the ticket also
//    reads every message the client exchanged with the office from N days
//    before that ticket started until it ends (until now, while it is not
//    closed). N is the office setting `historyRecentDays` (7 by default; 0
//    turns this part off). Reported on 30/11/2026: the client talked to
//    Pessoal in the afternoon, wrote again at night, the new ticket went to
//    Financeiro, and Financeiro could not read what Pessoal had just answered;
//    in production 5 of 53 tickets of three days were in that situation. The
//    window starts from the ticket, not from today, so opening an old closed
//    ticket does not open what other sectors talked to the client this week.
//
// The ticket that is open is not decided here: it is read whole.
//
// WHAT THE RULE DOES NOT PROMISE. It decides WHICH messages appear, by when
// each was exchanged (`createdAt`, always the moment the row was stored), not
// their later state: a message that was already in the conversation and is
// edited or deleted after the sector left appears as it is now, marked as
// edited or deleted. The edit history stays with the sector of the ticket.
//
// COST. One grouped query over the messages of the tickets that left, and one
// OR term per ticket that left and has a message of the sector, in each copy
// of the filter. Fine for tens of such tickets per client; with hundreds (an
// office with `keepUserAndQueue` disabled, where closing takes the sector off
// the ticket) add an index on Messages (ticketId, queueId, createdAt) first.

export interface SectorReach {
  ticketId: number;
  // the last message exchanged in a sector of the attendant on that ticket
  until: Date;
}

export interface SectorHistory {
  // tickets of the client that are now in a sector of the attendant
  sectorTicketIds: number[];
  // tickets that left: how far the sector of the attendant went in each
  reach: SectorReach[];
}

export const NO_SECTOR_HISTORY: SectorHistory = {
  sectorTicketIds: [],
  reach: []
};

interface TicketSector {
  id: number;
  queueId: number | null;
}

const inSectors = (queueIds: number[], queueId: number | null | undefined) =>
  queueId !== null && queueId !== undefined && queueIds.includes(queueId);

// Given the tickets of ONE client in ONE office (the caller bounds both), how
// far the sectors of the attendant reach in each.
export const sectorHistoryOf = async (
  tickets: TicketSector[],
  companyId: number,
  queueIds: number[],
  currentTicketId: number
): Promise<SectorHistory> => {
  if (!queueIds.length) return NO_SECTOR_HISTORY;
  const sectorTicketIds = tickets
    .filter(ticket => inSectors(queueIds, ticket.queueId))
    .map(ticket => ticket.id);
  const gone = tickets
    .filter(
      ticket =>
        ticket.id !== currentTicketId && !inSectors(queueIds, ticket.queueId)
    )
    .map(ticket => ticket.id);
  if (!gone.length) return { sectorTicketIds, reach: [] };
  const rows = (await Message.findAll({
    attributes: ["ticketId", [fn("max", col("createdAt")), "until"]],
    where: {
      ticketId: { [Op.in]: gone },
      companyId,
      queueId: { [Op.in]: queueIds }
    },
    group: ["ticketId"],
    raw: true,
    logging: false
  })) as unknown as { ticketId: number; until: Date | string }[];
  return {
    sectorTicketIds,
    // a row without a date opens nothing (`new Date(null)` would be 1970)
    reach: rows
      .filter(row => row.until)
      .map(row => ({
        ticketId: Number(row.ticketId),
        until: new Date(row.until)
      }))
      .filter(row => !Number.isNaN(row.until.getTime()))
  };
};

// The same, loading the tickets of the client.
export const loadSectorHistory = async (
  contactId: number,
  companyId: number,
  queueIds: number[],
  currentTicketId: number
): Promise<SectorHistory> => {
  if (!queueIds.length) return NO_SECTOR_HISTORY;
  const tickets = await Ticket.findAll({
    where: { contactId, companyId },
    attributes: ["id", "queueId"]
  });
  return sectorHistoryOf(tickets, companyId, queueIds, currentTicketId);
};

// Part 4 of the rule: the recent conversations of the client, from any
// sector.
export const RECENT_HISTORY_DAYS = "historyRecentDays";
export const RECENT_HISTORY_DAY_OPTIONS = [0, 1, 3, 7, 15, 30];
export const DEFAULT_RECENT_HISTORY_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

// Only the values the settings screen offers; anything else (an absent
// setting, a value written by hand) is the default.
export const parseRecentHistoryDays = (value: unknown): number => {
  // `Number("")` is 0, which would turn the window off
  const text = typeof value === "string" ? value.trim() : "";
  const days = /^\d+$/.test(text) ? Number(text) : NaN;
  return RECENT_HISTORY_DAY_OPTIONS.includes(days)
    ? days
    : DEFAULT_RECENT_HISTORY_DAYS;
};

export interface RecentWindow {
  from: Date;
  // null while the ticket is not closed: up to now, and what comes next
  until: Date | null;
}

interface WindowTicket {
  id: number;
  status: string;
  createdAt: Date | string;
}

const validDate = (value: Date | string | null | undefined): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// From N days before the ticket started until it ended: its last message once
// it is closed (or its start, when it has none).
export const recentWindowOf = async (
  ticket: WindowTicket,
  companyId: number,
  days: number
): Promise<RecentWindow | null> => {
  const start = validDate(ticket.createdAt);
  if (!days || !start) return null;
  const from = new Date(start.getTime() - days * DAY_MS);
  if (ticket.status !== "closed") return { from, until: null };
  const last = await Message.findOne({
    where: { ticketId: ticket.id, companyId },
    attributes: ["createdAt"],
    order: [["createdAt", "DESC"]],
    logging: false
  });
  return { from, until: validDate(last?.createdAt) || start };
};

// The same, reading the setting of the office and the ticket.
export const loadRecentWindow = async (
  ticketId: number,
  companyId: number
): Promise<RecentWindow | null> => {
  const days = parseRecentHistoryDays(
    await GetCompanySetting(
      companyId,
      RECENT_HISTORY_DAYS,
      String(DEFAULT_RECENT_HISTORY_DAYS)
    )
  );
  if (!days) return null;
  const ticket = await Ticket.findOne({
    where: { id: ticketId, companyId },
    attributes: ["id", "status", "createdAt"],
    logging: false
  });
  return ticket ? recentWindowOf(ticket, companyId, days) : null;
};

const recentRange = ({ from, until }: RecentWindow) =>
  until ? { [Op.gte]: from, [Op.lte]: until } : { [Op.gte]: from };

// One message, opened by id: was it exchanged inside the window? Asked to the
// database with the same comparison as the filter below.
export const recentWindowHasMessage = async (
  message: { id: string; ticketId: number },
  companyId: number,
  recent: RecentWindow | null
): Promise<boolean> => {
  if (!recent) return false;
  const found = await Message.count({
    where: {
      id: message.id,
      ticketId: message.ticketId,
      companyId,
      createdAt: recentRange(recent)
    },
    logging: false
  });
  return found > 0;
};

// The rule as a filter of `Messages`. It does not bound the client or the
// office: the caller does.
//
// The second branch looks redundant with the third (a message of the sector
// is never later than the last message of the sector) and is not: `until` is
// a JavaScript date, of milliseconds, and PostgreSQL keeps microseconds, so
// the very last message of the sector could fall just after it.
export const sectorHistoryFence = (
  currentTicketId: number,
  queueIds: number[],
  history: SectorHistory,
  recent: RecentWindow | null = null
): WhereOptions => ({
  [Op.or]: [
    {
      ticketId: {
        [Op.in]: Array.from(
          new Set([currentTicketId, ...history.sectorTicketIds])
        )
      }
    },
    { queueId: { [Op.in]: queueIds } },
    ...history.reach.map(({ ticketId, until }) => ({
      ticketId,
      createdAt: { [Op.lte]: until }
    })),
    ...(recent ? [{ createdAt: recentRange(recent) }] : [])
  ]
});

// The part of the rule that needs no query, for one message of another ticket
// of the client: its ticket is in a sector of the attendant now, or the
// message itself was exchanged in one.
export const seesHistoryMessage = (
  queueIds: number[],
  messageQueueId: number | null | undefined,
  sourceTicketQueueId: number | null | undefined
): boolean =>
  inSectors(queueIds, sourceTicketQueueId) ||
  inSectors(queueIds, messageQueueId);

// The rest of it: the message was already in the conversation when a sector
// of the attendant last exchanged a message on that ticket. Asked to the
// database with the same comparison as the filter above, so that a message
// opened by id and the list never disagree.
export const sectorReachedMessage = async (
  message: { id: string; ticketId: number },
  companyId: number,
  queueIds: number[]
): Promise<boolean> => {
  if (!queueIds.length) return false;
  const last = await Message.findOne({
    where: {
      ticketId: message.ticketId,
      companyId,
      queueId: { [Op.in]: queueIds }
    },
    attributes: ["createdAt"],
    order: [["createdAt", "DESC"]],
    logging: false
  });
  if (!last || !last.createdAt) return false;
  const until = new Date(last.createdAt);
  if (Number.isNaN(until.getTime())) return false;
  const found = await Message.count({
    where: {
      id: message.id,
      ticketId: message.ticketId,
      companyId,
      createdAt: { [Op.lte]: until }
    },
    logging: false
  });
  return found > 0;
};
