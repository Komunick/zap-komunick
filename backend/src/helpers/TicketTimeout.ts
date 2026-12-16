import { GetCompanySetting } from "./CheckSettings";
import { logger } from "../utils/logger";

export const MAX_TIMEOUT_MINUTES = 365 * 24 * 60;
export const TICKET_TIMEOUT_KEYS = [
  "noQueueTimeout",
  "openTicketTimeout",
  "pendingTicketTimeout",
  "chatbotTicketTimeout",
  "ratingsTimeout",
  "autoReopenTimeout"
] as const;
type TimeoutKey = (typeof TICKET_TIMEOUT_KEYS)[number];

export const isTicketTimeout = (key: string): key is TimeoutKey =>
  TICKET_TIMEOUT_KEYS.some(k => k === key);

export function parseTicketTimeout(value: unknown): number | null {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^\d+$/.test(String(value))
  )
    return null;
  const minutes = Number(value);
  return Number.isSafeInteger(minutes) && minutes <= MAX_TIMEOUT_MINUTES
    ? minutes
    : null;
}

// Reject invalid data already stored by older versions. A future cutoff
// could otherwise close every pending conversation of a company.
export async function readTicketTimeout(companyId: number, key: TimeoutKey) {
  const value = await GetCompanySetting(
    companyId,
    key,
    key === "ratingsTimeout" ? "5" : "0"
  );
  const minutes = parseTicketTimeout(value);
  if (minutes === null) {
    logger.warn({ companyId, key }, "Invalid ticket timeout ignored");
    return 0;
  }
  return minutes;
}
