import Schedule from "../../models/Schedule";
import { logger } from "../../utils/logger";
import CreateNextOccurrenceService from "./CreateNextOccurrenceService";

export const pendingVersion = (row: Schedule) => ({
  id: row.id,
  companyId: row.companyId,
  status: row.status,
  sendAt: row.sendAt,
  sentAt: null,
  updatedAt: row.updatedAt
});

export const hasSeries = (row: Schedule) =>
  Boolean(row.recurrence && row.recurrence !== "none");

export async function resumeSeries(row: Schedule, now?: Date) {
  try {
    if (now) await CreateNextOccurrenceService(row, now);
    else await CreateNextOccurrenceService(row);
  } catch (error) {
    logger.error(
      { scheduleId: row.id, message: error?.message },
      "Could not advance schedule, will reconcile"
    );
  }
}

// Recover only the state we observed. A concurrent edit, completion or
// delivery checkpoint wins over stale monitor results.
export async function expireSchedule(row: Schedule, now: Date) {
  const accepted = row.deliveryStage === "accepted";
  const [changed] = await Schedule.update(
    {
      status: accepted ? "ENVIADA" : "ERRO",
      ...(accepted && { sentAt: row.updatedAt }),
      ...(row.status === "PENDENTE" && { deliveryStage: "ready" }),
      recurrencePending: hasSeries(row)
    },
    { where: pendingVersion(row) }
  );
  if (changed) await resumeSeries(row, now);
}
