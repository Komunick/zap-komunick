import Schedule from "../../models/Schedule";
import AppError from "../../errors/AppError";

const DeleteService = async (
  id: string | number,
  companyId: number
): Promise<void> => {
  const schedule = await Schedule.findOne({
    where: { id, companyId }
  });

  if (!schedule) {
    throw new AppError("ERR_NO_SCHEDULE_FOUND", 404);
  }

  // Never remove the only durable record of an in-flight dispatch.
  if (schedule.status === "ENVIANDO" || schedule.recurrencePending)
    throw new AppError("ERR_SCHEDULE_CHANGED", 409);
  const count = await Schedule.destroy({
    where: {
      id: schedule.id,
      companyId,
      status: schedule.status,
      updatedAt: schedule.updatedAt
    }
  });
  if (!count) throw new AppError("ERR_SCHEDULE_CHANGED", 409);
};

export default DeleteService;
