import { DateTime } from "luxon";
import { possibleInstants, scheduleZone } from "./ScheduleCalendar";

// Zap Komunick: recurring scheduled messages (docs/PRD.md, RF-006)

export const SCHEDULE_RECURRENCES = [
  "none",
  "daily",
  "weekly",
  "monthly",
  "yearly"
] as const;

export type ScheduleRecurrence = (typeof SCHEDULE_RECURRENCES)[number];

const units = {
  daily: "days",
  weekly: "weeks",
  monthly: "months",
  yearly: "years"
} as const;

// enough for decades of daily messages; protects against bad data
const MAX_STEPS = 50000;

export function isValidRecurrence(value: unknown): value is ScheduleRecurrence {
  return SCHEDULE_RECURRENCES.includes(value as ScheduleRecurrence);
}

/**
 * Next send date of a series after the given moment. Occurrences are always
 * computed from the first one (anchor), so a series on the 31st goes to the
 * last day of shorter months and comes back to the 31st afterwards. Missed
 * occurrences (e.g. the server was down) are skipped. Returns null when the
 * series does not repeat or has ended.
 */
export function nextOccurrence(
  anchor: Date,
  recurrence: string,
  after: Date,
  endAt?: Date | null,
  timezone?: string | null
): Date | null {
  if (!isValidRecurrence(recurrence) || recurrence === "none") {
    return null;
  }

  const unit = units[recurrence];
  const zone = scheduleZone(timezone);
  const first = DateTime.fromJSDate(anchor, { zone });
  const elapsed = DateTime.fromJSDate(after, { zone })
    .diff(first, unit)
    .get(unit);
  // Advance by local calendar units from the original day, never by 24h.
  // Skip a spring gap, choose the first instant of an autumn fold once.
  for (
    let step = Math.max(1, Math.floor(elapsed));
    step <= MAX_STEPS;
    step += 1
  ) {
    const local = first.plus({ [unit]: step });
    if (local.hour !== first.hour || local.minute !== first.minute) continue;
    const candidate = possibleInstants(local)[0].toJSDate();
    if (candidate > after) {
      return endAt && candidate > endAt ? null : candidate;
    }
  }
  return null;
}
