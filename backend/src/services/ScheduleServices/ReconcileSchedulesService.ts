import { Queue } from "bull";
import { Op } from "sequelize";
import Schedule from "../../models/Schedule";
import { logger } from "../../utils/logger";
import {
  expireSchedule,
  pendingVersion,
  resumeSeries
} from "./ScheduleDelivery";

const BATCH_SIZE = 200;
const RESERVATION_MS = 15 * 60 * 1000;

const reconcile = async (queue: Queue, row: Schedule, now: Date) => {
  if (row.recurrencePending) {
    await resumeSeries(row, now);
    return;
  }
  if (row.status === "ENVIANDO") {
    // The worker died during delivery. Never repeat an uncertain send.
    await expireSchedule(row, now);
    return;
  }
  const due = row.sendAt.getTime();
  const jobId = "schedule-" + row.id + "-" + due;
  if (row.status === "AGENDADA") {
    const job = await queue.getJob(jobId);
    if (job) {
      const state = await job.getState();
      if (state !== "failed" && state !== "completed") return;
      await job.remove();
    }
  }
  if (due < now.getTime()) {
    // No viable job was found. Continue the series without sending late.
    await expireSchedule(row, now);
    return;
  }
  if (row.status === "PENDENTE") {
    const [reserved] = await Schedule.update(
      { status: "AGENDADA", deliveryStage: "ready" },
      { where: pendingVersion(row) }
    );
    if (!reserved) return;
  }
  // Bull de-duplicates the ID across processes. A failed or ambiguous add
  // leaves AGENDADA visible to subsequent scans, including after restarts.
  await queue.add(
    "SendMessage",
    { scheduleId: row.id, expectedAt: due },
    {
      jobId,
      delay: Math.max(0, due - Date.now()),
      removeOnComplete: true,
      removeOnFail: true
    }
  );
};

export default async function reconcileSchedules(
  queue: Queue,
  now = new Date()
) {
  let id = 0;
  for (;;) {
    const rows = await Schedule.findAll({
      where: {
        id: { [Op.gt]: id },
        [Op.or]: [
          { recurrencePending: true },
          {
            status: { [Op.in]: ["PENDENTE", "AGENDADA"] },
            sentAt: null,
            sendAt: { [Op.lte]: new Date(now.getTime() + 30000) }
          },
          {
            status: "ENVIANDO",
            sentAt: null,
            updatedAt: { [Op.lt]: new Date(now.getTime() - RESERVATION_MS) }
          }
        ]
      },
      limit: BATCH_SIZE,
      order: [["id", "ASC"]]
    });
    // eslint-disable-next-line no-restricted-syntax
    for (const row of rows) {
      try {
        await reconcile(queue, row, now);
      } catch (error) {
        logger.error(
          { scheduleId: row.id, message: error?.message },
          "Schedule reconciliation failed, will retry"
        );
      }
    }
    if (rows.length < BATCH_SIZE) return;
    id = rows[rows.length - 1].id;
  }
}
