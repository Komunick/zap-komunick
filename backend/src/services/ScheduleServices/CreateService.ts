import * as Yup from "yup";
import { Op } from "sequelize";

import AppError from "../../errors/AppError";
import Schedule from "../../models/Schedule";
import Contact from "../../models/Contact";
import ContactTag from "../../models/ContactTag";
import Tag from "../../models/Tag";
import sequelize from "../../database";
import { isValidRecurrence } from "../../helpers/ScheduleRecurrence";
import {
  businessDayInZone,
  scheduleInstant
} from "../../helpers/ScheduleCalendar";
import {
  isValidScheduleMediaPath,
  mergeRecipients
} from "../../helpers/ScheduleTargets";
import { loadTicketViewer } from "../TicketServices/AuthorizeTicketContextService";
import {
  parseScheduleReference,
  resolveStandaloneScheduleQueue,
  resolveTicketScheduleRoute
} from "./AuthorizeScheduleRouteService";

interface Request {
  body: string;
  sendAt: Date | string;
  timezone?: string | null;
  contactId?: number | string | null;
  companyId: number;
  userId: number;
  queueId?: number | string | null;
  ticketId?: number | string | null;
  saveMessage?: boolean;
  recurrence?: string;
  recurrenceEndAt?: Date | string | null;
  // Zap Komunick: several recipients, attachment and business days
  contactIds?: unknown[];
  tagId?: number | string | null;
  mediaPath?: string | null;
  mediaName?: string | null;
  businessDaysOnly?: boolean;
}

export const validateRecurrence = (
  recurrence: string,
  sendAt: Date | string,
  recurrenceEndAt?: Date | string | null
) => {
  if (!isValidRecurrence(recurrence)) {
    throw new AppError("ERR_INVALID_RECURRENCE");
  }
  if (
    recurrence !== "none" &&
    recurrenceEndAt &&
    new Date(recurrenceEndAt).getTime() < new Date(sendAt).getTime()
  ) {
    throw new AppError("ERR_INVALID_RECURRENCE_END");
  }
};

export const validateScheduleMedia = (
  mediaPath: string | null | undefined,
  companyId: number
) => {
  if (mediaPath && !isValidScheduleMediaPath(mediaPath, companyId)) {
    throw new AppError("ERR_INVALID_SCHEDULE_MEDIA");
  }
};

/** Send moment of a schedule: the next business day when asked for. */
export const effectiveSendAt = (
  sendAt: Date | string,
  businessDaysOnly?: boolean,
  timezone?: string | null
): Date =>
  businessDaysOnly
    ? businessDayInZone(new Date(sendAt), timezone)
    : new Date(sendAt);

const resolveRecipients = async (
  companyId: number,
  contactIds: unknown[],
  tagId?: number | string | null
): Promise<number[]> => {
  let tagContactIds: number[] = [];
  if (tagId) {
    const tag = await Tag.findOne({ where: { id: tagId, companyId } });
    if (!tag) {
      throw new AppError("ERR_NO_TAG_FOUND", 404);
    }
    tagContactIds = (
      await ContactTag.findAll({
        where: { tagId: tag.id },
        attributes: ["contactId"]
      })
    ).map(item => item.contactId);
  }

  let ids: number[];
  try {
    ids = mergeRecipients(contactIds, tagContactIds);
  } catch (error) {
    throw new AppError(error.message, 400);
  }

  // only contacts of the company
  const contacts = await Contact.findAll({
    where: { id: { [Op.in]: ids }, companyId },
    attributes: ["id"]
  });
  if (contacts.length === 0) {
    throw new AppError("ERR_NO_CONTACT_FOUND", 404);
  }
  return contacts.map(contact => contact.id);
};

/**
 * Creates the same schedule for each recipient (chosen contacts and the
 * contacts of a tag).
 */
export const CreateSchedulesService = async ({
  body,
  sendAt,
  timezone = null,
  contactId,
  contactIds = [],
  tagId,
  companyId,
  userId,
  queueId,
  ticketId,
  saveMessage,
  recurrence = "none",
  recurrenceEndAt = null,
  mediaPath = null,
  mediaName = null,
  businessDaysOnly = false
}: Request): Promise<Schedule[]> => {
  const schema = Yup.object().shape({
    body: Yup.string().required().min(5),
    sendAt: Yup.string().required()
  });

  try {
    await schema.validate({ body, sendAt });
  } catch (err) {
    throw new AppError(err.message);
  }

  const requestedAt = scheduleInstant(sendAt, timezone);
  const endAt =
    recurrence !== "none" && recurrenceEndAt
      ? scheduleInstant(recurrenceEndAt, timezone, true)
      : null;
  validateRecurrence(recurrence, requestedAt, endAt);
  validateScheduleMedia(mediaPath, companyId);

  const viewer = await loadTicketViewer({ companyId, userId });
  const scheduleTicketId = parseScheduleReference(
    ticketId,
    "ERR_SCHEDULE_TICKET_CONTEXT"
  );
  const requestedQueueId = parseScheduleReference(
    queueId,
    "ERR_SCHEDULE_QUEUE_REQUIRED"
  );
  const requestedContacts =
    contactId == null || contactId === ""
      ? contactIds
      : [contactId, ...contactIds];
  const ticket =
    scheduleTicketId === null
      ? null
      : await resolveTicketScheduleRoute(viewer, scheduleTicketId);
  if (
    ticket &&
    (tagId ||
      (requestedQueueId !== null && requestedQueueId !== ticket.queueId) ||
      requestedContacts.some(
        id =>
          parseScheduleReference(id, "ERR_SCHEDULE_TICKET_CONTEXT") !==
          ticket.contactId
      ))
  ) {
    throw new AppError("ERR_SCHEDULE_TICKET_CONTEXT");
  }
  const scheduleQueueId = ticket
    ? (ticket.queueId ?? null)
    : await resolveStandaloneScheduleQueue(viewer, requestedQueueId);
  const routingMode = ticket
    ? scheduleQueueId === null
      ? "ticket"
      : "ticket_queue"
    : scheduleQueueId === null
      ? null
      : "queue";
  const recipients = ticket
    ? [ticket.contactId]
    : await resolveRecipients(companyId, requestedContacts, tagId);

  const repeats = recurrence !== "none";
  const scheduledAt = effectiveSendAt(requestedAt, businessDaysOnly, timezone);

  const created = await sequelize.transaction(async transaction =>
    Schedule.bulkCreate(
      recipients.map(recipientId => ({
        body,
        sendAt: scheduledAt,
        timezone,
        contactId: recipientId,
        ticketId: scheduleTicketId,
        queueId: scheduleQueueId,
        routingMode,
        companyId,
        userId,
        saveMessage,
        status: "PENDENTE",
        recurrence,
        recurrenceEndAt: endAt,
        // the series follows the requested date, not the shifted one
        recurrenceAnchorAt: repeats ? requestedAt : null,
        mediaPath: mediaPath || null,
        mediaName: mediaPath ? mediaName || null : null,
        businessDaysOnly: !!businessDaysOnly
      })),
      { transaction }
    )
  );

  return Schedule.findAll({
    where: { id: { [Op.in]: created.map(schedule => schedule.id) } },
    include: [{ model: Contact, as: "contact" }],
    order: [["id", "ASC"]]
  });
};

const CreateService = async (request: Request): Promise<Schedule> => {
  const [schedule] = await CreateSchedulesService({
    ...request,
    contactIds: [],
    tagId: null
  });
  return schedule;
};

export default CreateService;
