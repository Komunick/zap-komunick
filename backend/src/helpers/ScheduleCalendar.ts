import { DateTime, IANAZone } from "luxon";
import AppError from "../errors/AppError";
import { brazilianHolidays } from "./BusinessDays";

// Luxon 3.7 implements this method, but the locked declarations predate it.
export const possibleInstants = (local: DateTime): DateTime[] =>
  (
    local as DateTime & { getPossibleOffsets(): DateTime[] }
  ).getPossibleOffsets();

export const scheduleZone = (zone?: string | null): string => {
  const name = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (typeof name !== "string" || !IANAZone.isValidZone(name)) {
    throw new AppError("ERR_SCHEDULE_TIMEZONE");
  }
  return name;
};

// New clients send civil time and an IANA zone. Older clients already sent
// instants with offsets, which must remain instants during the transition.
export function scheduleInstant(
  value: Date | string,
  timezone?: string | null,
  endOfDay = false
): Date {
  const zone = scheduleZone(timezone);
  const invalid = () => new AppError("ERR_SCHEDULE_TIME");
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw invalid();
    return value;
  }
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?$/.test(value)
  )
    throw invalid();
  const local = DateTime.fromISO(value, { zone });
  if (!local.isValid) throw invalid();
  if (endOfDay && value.length === 10) {
    if (local.toISODate() !== value) throw invalid();
    return local.endOf("day").toJSDate();
  }
  if (!value.includes("T")) throw invalid();
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    // Do not silently shift an impossible wall time. A repeated time needs
    // an explicit offset or another time selected by the user.
    if (
      local.toFormat("yyyy-MM-dd'T'HH:mm") !== value.slice(0, 16) ||
      possibleInstants(local).length !== 1
    )
      throw invalid();
  }
  return local.toJSDate();
}

export function businessDayInZone(
  instant: Date,
  timezone?: string | null
): Date {
  const start = DateTime.fromJSDate(instant, { zone: scheduleZone(timezone) });
  for (let day = 0; day < 30; day += 1) {
    const candidate = start.plus({ days: day });
    if (
      candidate.weekday > 5 ||
      candidate.hour !== start.hour ||
      candidate.minute !== start.minute
    )
      continue;
    if (
      !brazilianHolidays(candidate.year).some(
        h => h.date === candidate.toISODate()
      )
    )
      return candidate.toJSDate();
  }
  throw new AppError("ERR_SCHEDULE_TIME");
}
