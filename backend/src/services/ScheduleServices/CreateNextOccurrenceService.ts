import sequelize from "../../database";
import { getIO } from "../../libs/socket";
import Contact from "../../models/Contact";
import Schedule from "../../models/Schedule";
import { nextOccurrence } from "../../helpers/ScheduleRecurrence";
import { businessDayInZone } from "../../helpers/ScheduleCalendar";

// Zap Komunick: creates the next send of a recurring schedule after the current
// one was processed (docs/PRD.md, RF-006)
const CreateNextOccurrenceService = async (
  schedule: Schedule,
  now: Date = new Date()
): Promise<Schedule | null> => {
  if (!schedule?.recurrence || schedule.recurrence === "none") {
    return null;
  }

  // Consume the durable flag in the same transaction that inserts the next
  // occurrence. A rollback leaves it set for the next monitor tick.
  const next = await sequelize.transaction(async transaction => {
    const [reserved] = await Schedule.update(
      { recurrencePending: false },
      {
        where: {
          id: schedule.id,
          companyId: schedule.companyId,
          recurrencePending: true
        },
        transaction
      }
    );
    if (!reserved) return null;
    const anchor = new Date(schedule.recurrenceAnchorAt || schedule.sendAt);
    const after = new Date(
      Math.max(now.getTime(), new Date(schedule.sendAt).getTime())
    );

    const sendAt = nextOccurrence(
      anchor,
      schedule.recurrence,
      after,
      schedule.recurrenceEndAt ? new Date(schedule.recurrenceEndAt) : null,
      schedule.timezone
    );

    if (!sendAt) {
      return null;
    }

    // Zap Komunick: business days (docs/PRD.md, RF-008)
    const finalSendAt = schedule.businessDaysOnly
      ? businessDayInZone(sendAt, schedule.timezone)
      : sendAt;

    return Schedule.create(
      {
        body: schedule.body,
        sendAt: finalSendAt,
        timezone: schedule.timezone,
        contactId: schedule.contactId,
        ticketId: schedule.ticketId,
        queueId: schedule.queueId,
        routingMode: schedule.routingMode,
        companyId: schedule.companyId,
        userId: schedule.userId,
        saveMessage: schedule.saveMessage,
        status: "PENDENTE",
        recurrence: schedule.recurrence,
        recurrenceEndAt: schedule.recurrenceEndAt,
        recurrenceAnchorAt: anchor,
        mediaPath: schedule.mediaPath,
        mediaName: schedule.mediaName,
        businessDaysOnly: schedule.businessDaysOnly
      },
      { transaction }
    );
  });
  if (!next) return null;

  await next.reload({ include: [{ model: Contact, as: "contact" }] });

  const io = getIO();
  io.to(`company-${next.companyId}-mainchannel`).emit(
    `company-${next.companyId}-schedule`,
    {
      action: "create",
      schedule: next
    }
  );

  return next;
};

export default CreateNextOccurrenceService;
