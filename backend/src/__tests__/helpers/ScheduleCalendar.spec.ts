import {
  businessDayInZone,
  scheduleInstant
} from "../../helpers/ScheduleCalendar";
import { nextOccurrence } from "../../helpers/ScheduleRecurrence";

const ny = "America/New_York";

it.each([
  ["America/St_Johns", "2027-01-11T10:00", "2027-01-11T13:30:00Z"],
  [ny, "2027-03-14T04:00", "2027-03-14T08:00:00Z"],
  ["America/Sao_Paulo", "2027-01-11T10:00", "2027-01-11T13:00:00Z"],
  ["UTC", "2027-01-11T10:00-03:00", "2027-01-11T13:00:00Z"]
])("converts %s civil times and legacy instants", (zone, local, iso) => {
  expect(scheduleInstant(local, zone)).toEqual(new Date(iso));
});
it.each(["2027-03-14T02:30", "2027-11-07T01:30", "2027-02-31T12:00", "bad"])(
  "rejects invalid or ambiguous first times %s",
  value => {
    expect(() => scheduleInstant(value, ny)).toThrow("ERR_SCHEDULE_TIME");
  }
);
it("rejects unknown zones", () => {
  expect(() => scheduleInstant("2027-01-11T10:00", "America/Invalid")).toThrow(
    "ERR_SCHEDULE_TIMEZONE"
  );
});
it("moves off weekends only in the requested timezone", () => {
  const zone = "America/Rio_Branco";
  const friday = scheduleInstant("2027-01-08T23:30", zone);
  expect(businessDayInZone(friday, zone)).toEqual(friday);
  expect(
    businessDayInZone(scheduleInstant("2027-01-09T00:00", zone), zone)
  ).toEqual(new Date("2027-01-11T05:00Z"));
});
it("retains 9am across DST and computes the end of a different-offset day", () => {
  const first = scheduleInstant("2027-03-13T09:00", ny);
  expect(nextOccurrence(first, "daily", first, null, ny)).toEqual(
    new Date("2027-03-14T13:00Z")
  );
  expect(scheduleInstant("2027-03-14", ny, true)).toEqual(
    new Date("2027-03-15T03:59:59.999Z")
  );
});
it("skips a missing occurrence, and selects the first repeated hour only once", () => {
  const spring = scheduleInstant("2027-03-13T02:30", ny);
  expect(nextOccurrence(spring, "daily", spring, null, ny)).toEqual(
    new Date("2027-03-15T06:30Z")
  );
  const autumn = scheduleInstant("2027-11-06T01:30", ny);
  const fold = nextOccurrence(autumn, "daily", autumn, null, ny);
  expect(fold).toEqual(new Date("2027-11-07T05:30Z"));
  expect(nextOccurrence(autumn, "daily", fold, null, ny)).toEqual(
    new Date("2027-11-08T06:30Z")
  );
});
