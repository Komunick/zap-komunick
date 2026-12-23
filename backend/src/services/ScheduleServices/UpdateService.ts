import * as Yup from "yup";

import { scheduleInstant } from "../../helpers/ScheduleCalendar";
import AppError from "../../errors/AppError";
import Contact from "../../models/Contact";
import Schedule from "../../models/Schedule";
import User from "../../models/User";
import { loadTicketViewer } from "../TicketServices/AuthorizeTicketContextService";
import {
  parseScheduleReference,
  resolveStandaloneScheduleQueue,
  resolveTicketScheduleRoute
} from "./AuthorizeScheduleRouteService";
import { pendingVersion } from "./ScheduleDelivery";
import ShowService from "./ShowService";
import {
  effectiveSendAt as businessSendAt,
  validateRecurrence,
  validateScheduleMedia
} from "./CreateService";

interface ScheduleData {
  id?: number;
  body?: string;
  sendAt?: Date | string;
  timezone?: string;
  saveMessage?: boolean;
  reschedule?: boolean;
  contactId?: number | string | null;
  companyId?: number;
  ticketId?: number | string | null;
  queueId?: number | string | null;
  userId?: number | string | null;
  recurrence?: string;
  recurrenceEndAt?: Date | string | null;
  mediaPath?: string | null;
  mediaName?: string | null;
  businessDaysOnly?: boolean;
}

interface Request {
  scheduleData: ScheduleData;
  id: string | number;
  companyId: number;
  actorId: string | number;
}

const UpdateUserService = async ({
  scheduleData,
  id,
  companyId,
  actorId
}: Request): Promise<Schedule | undefined> => {
  const viewer = await loadTicketViewer({ companyId, userId: actorId });
  if (!viewer.isAdmin) throw new AppError("ERR_NO_PERMISSION", 403);

  const schedule = await ShowService(id, companyId);

  if (schedule?.companyId !== companyId) {
    throw new AppError("Não é possível alterar registros de outra empresa");
  }

  const retry = scheduleData.reschedule === true;
  if (
    schedule.sentAt ||
    schedule.recurrencePending ||
    (retry
      ? schedule.status !== "ERRO" || schedule.deliveryStage !== "ready"
      : !["AGENDADA", "PENDENTE"].includes(schedule.status))
  ) {
    throw new AppError("ERR_SCHEDULE_CHANGED", 409);
  }
  const schema = Yup.object().shape({
    body: Yup.string().min(5)
  });

  const { body, sendAt, saveMessage, contactId, ticketId, queueId, userId } =
    scheduleData;

  try {
    await schema.validate({ body });
  } catch (err) {
    throw new AppError(err.message);
  }

  const storedTicketId = schedule.ticketId ?? null;
  const requestedTicketId =
    ticketId === undefined
      ? storedTicketId
      : parseScheduleReference(ticketId, "ERR_SCHEDULE_TICKET_CONTEXT");
  const ticketRoute =
    storedTicketId !== null ||
    schedule.routingMode === "ticket" ||
    schedule.routingMode === "ticket_queue";
  if (
    requestedTicketId !== storedTicketId ||
    (ticketRoute && storedTicketId === null)
  ) {
    throw new AppError("ERR_SCHEDULE_TICKET_CONTEXT");
  }

  const recipientId = parseScheduleReference(
    contactId === undefined ? schedule.contactId : contactId,
    "ERR_NO_CONTACT_FOUND"
  );
  const ownerId = parseScheduleReference(
    userId === undefined ? schedule.userId : userId,
    "ERR_NO_PERMISSION"
  );
  if (
    ownerId !== null &&
    !(await User.findOne({
      where: { id: ownerId, companyId },
      attributes: ["id"]
    }))
  ) {
    throw new AppError("ERR_NO_PERMISSION", 403);
  }

  const requestedQueueId =
    queueId === undefined
      ? (schedule.queueId ?? null)
      : parseScheduleReference(queueId, "ERR_SCHEDULE_QUEUE_REQUIRED");
  let scheduleQueueId: number | null;
  let routingMode: Schedule["routingMode"];
  if (ticketRoute) {
    const ticket = await resolveTicketScheduleRoute(viewer, storedTicketId);
    scheduleQueueId = ticket.queueId ?? null;
    const storedQueueId = schedule.queueId ?? null;
    if (
      recipientId !== ticket.contactId ||
      (queueId !== undefined && requestedQueueId !== scheduleQueueId) ||
      (schedule.routingMode === "ticket_queue" &&
        (storedQueueId === null || storedQueueId !== scheduleQueueId))
    ) {
      throw new AppError("ERR_SCHEDULE_TICKET_CONTEXT");
    }
    routingMode = scheduleQueueId === null ? "ticket" : "ticket_queue";
  } else {
    if (
      recipientId === null ||
      !(await Contact.findOne({
        where: { id: recipientId, companyId },
        attributes: ["id"]
      }))
    ) {
      throw new AppError("ERR_NO_CONTACT_FOUND", 404);
    }
    if (
      requestedQueueId === null &&
      (schedule.routingMode === "queue" || schedule.queueId != null)
    ) {
      throw new AppError("ERR_SCHEDULE_QUEUE_REQUIRED");
    }
    scheduleQueueId = await resolveStandaloneScheduleQueue(
      viewer,
      requestedQueueId
    );
    routingMode = scheduleQueueId === null ? null : "queue";
  }

  // Zap Komunick: recurrence (docs/PRD.md, RF-006)
  // The original series already advanced after its failed attempt. Retrying
  // this occurrence must not create a second recurring series.
  const recurrence = retry
    ? "none"
    : (scheduleData.recurrence ?? schedule.recurrence ?? "none");
  const recurrenceEndAt =
    scheduleData.recurrenceEndAt !== undefined
      ? scheduleData.recurrenceEndAt
      : schedule.recurrenceEndAt;
  const timezone = scheduleData.timezone ?? schedule.timezone ?? null;
  const effectiveSendAt = scheduleInstant(sendAt ?? schedule.sendAt, timezone);
  if (retry && (!sendAt || effectiveSendAt.getTime() <= Date.now()))
    throw new AppError("ERR_SCHEDULE_FUTURE");
  const endAt =
    recurrence !== "none" && recurrenceEndAt
      ? scheduleInstant(recurrenceEndAt, timezone, true)
      : null;
  validateRecurrence(recurrence, effectiveSendAt, endAt);
  // Zap Komunick: attachment and business days (docs/PRD.md, RF-008)
  const businessDaysOnly =
    scheduleData.businessDaysOnly ?? schedule.businessDaysOnly ?? false;
  const businessDaysChanged =
    businessDaysOnly !== (schedule.businessDaysOnly ?? false);
  const mediaChanges: Partial<Schedule> = {};
  if (scheduleData.mediaPath !== undefined) {
    validateScheduleMedia(scheduleData.mediaPath, companyId);
    mediaChanges.mediaPath = scheduleData.mediaPath || null;
    mediaChanges.mediaName = scheduleData.mediaPath
      ? scheduleData.mediaName || null
      : null;
  }
  const repeats = recurrence !== "none";
  // editing the date or the recurrence starts the series again from there;
  // other edits keep the original anchor (e.g. monthly on the 31st)
  const restartSeries =
    !schedule.recurrenceAnchorAt ||
    timezone !== (schedule.timezone ?? null) ||
    recurrence !== (schedule.recurrence || "none") ||
    new Date(effectiveSendAt).getTime() !== new Date(schedule.sendAt).getTime();

  const nextSendAt =
    sendAt || businessDaysChanged
      ? businessSendAt(effectiveSendAt, businessDaysOnly, timezone)
      : schedule.sendAt;
  const changedDate = nextSendAt.getTime() !== schedule.sendAt.getTime();
  if (changedDate && nextSendAt.getTime() <= Date.now())
    throw new AppError("ERR_SCHEDULE_FUTURE");
  const [changed] = await Schedule.update(
    {
      body,
      timezone,
      sendAt: nextSendAt,
      ...(typeof saveMessage === "boolean" && { saveMessage }),
      ...((retry || changedDate) && {
        status: "PENDENTE",
        deliveryStage: "ready" as const
      }),
      contactId: recipientId,
      queueId: scheduleQueueId,
      routingMode,
      userId: ownerId,
      recurrence,
      recurrenceEndAt: endAt,
      recurrenceAnchorAt: repeats
        ? restartSeries
          ? effectiveSendAt
          : schedule.recurrenceAnchorAt
        : null,
      businessDaysOnly,
      ...mediaChanges
    },
    {
      where: {
        ...pendingVersion(schedule),
        recurrencePending: false,
        ...(retry && { deliveryStage: "ready" })
      }
    }
  );
  if (!changed) throw new AppError("ERR_SCHEDULE_CHANGED", 409);

  await schedule.reload();
  return schedule;
};

export default UpdateUserService;
