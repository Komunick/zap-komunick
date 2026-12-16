import BullQueue from "bull";
import { WAMessage } from "libzapitu-rf";
import {
  OfficialInbound,
  maskOfficialNumber,
  officialToWAMessage,
  parseOfficialWebhook
} from "../../helpers/WhatsappOfficialRules";
import { cacheLayer } from "../../libs/cache";
import { getWbot, Session } from "../../libs/wbot";
import Message from "../../models/Message";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import { logger } from "../../utils/logger";
import { handleMessage } from "../WbotServices/wbotMessageListener";
import { applyOfficialStatus, startOfficialSession } from "./OfficialChannel";

// Zap Komunick: what Meta posts to the webhook of the official channel
// (docs/PRD.md, RF-036). The webhook answers 200 at once and the work happens
// here, in a Bull queue, because Meta sends again what takes long.

interface WebhookJob {
  payload: unknown;
}

const DEDUP_SECONDS = 10 * 60;

// Created on first use: importing this module must not open Redis.
let queue: BullQueue.Queue<WebhookJob> | null = null;

export const getOfficialQueue = (): BullQueue.Queue<WebhookJob> => {
  if (!queue) {
    queue = new BullQueue<WebhookJob>(
      "WhatsappOfficialEvents",
      process.env.REDIS_URI || ""
    );
  }
  return queue;
};

export const enqueueOfficialWebhook = async (payload: unknown) => {
  await getOfficialQueue().add(
    { payload },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
      removeOnFail: true
    }
  );
};

const sessionOf = async (whatsappId: number): Promise<Session | null> => {
  try {
    return getWbot(whatsappId);
  } catch {
    const whatsapp = await Whatsapp.findByPk(whatsappId);
    return whatsapp?.official ? startOfficialSession(whatsapp) : null;
  }
};

/** Size and address of the media: the size limit of today applies to it. */
const withMediaInfo = async (
  session: Session,
  message: OfficialInbound,
  waMessage: Record<string, unknown>
) => {
  if (!message.media || !session.fetchOfficialMediaInfo) return;
  const content = Object.values(
    waMessage.message as Record<string, Record<string, unknown>>
  )[0];
  try {
    const info = await session.fetchOfficialMediaInfo(message.media.id);
    content.officialMediaUrl = info.url;
    if (info.fileSize) content.fileLength = info.fileSize;
  } catch (err) {
    // the download tries again with the media id
    logger.warn(
      { message: (err as Error)?.message },
      "Official channel: could not read the media details"
    );
  }
};

export const receiveOfficialMessage = async (
  session: Session,
  companyId: number,
  message: OfficialInbound
): Promise<void> => {
  const waMessage = officialToWAMessage(message);
  if (!waMessage) {
    logger.info(
      { whatsappId: session.id, type: message.type },
      "Official channel: message type not shown, ignored"
    );
    return;
  }
  // the wamid is the message id: Meta's retries do not show twice
  const known = await Message.count({ where: { id: message.id, companyId } });
  if (known) return;
  const lock = `official-wamid:${message.id}`;
  if (!(await cacheLayer.setIfAbsent(lock, "1", DEDUP_SECONDS))) return;
  try {
    await withMediaInfo(session, message, waMessage);
    await handleMessage(waMessage as unknown as WAMessage, session, companyId);
  } catch (err) {
    await cacheLayer.del(lock);
    throw err;
  }
};

export const processOfficialWebhook = async (
  payload: unknown
): Promise<void> => {
  // eslint-disable-next-line no-restricted-syntax
  for (const change of parseOfficialWebhook(payload)) {
    const account = await WhatsappOfficialAccount.findOne({
      where: { phoneNumberId: change.phoneNumberId },
      attributes: ["whatsappId", "companyId"]
    });
    if (!account) {
      logger.info(
        { phoneNumberId: maskOfficialNumber(change.phoneNumberId) },
        "Official channel: webhook for an unknown number, ignored"
      );

      continue;
    }
    // eslint-disable-next-line no-restricted-syntax
    for (const status of change.statuses) {
      await applyOfficialStatus(account.whatsappId, status);
    }
    if (change.messages.length) {
      const session = await sessionOf(account.whatsappId);
      if (!session?.official) {
        logger.warn(
          { whatsappId: account.whatsappId },
          "Official channel: message for a channel without session, ignored"
        );

        continue;
      }
      // eslint-disable-next-line no-restricted-syntax
      for (const message of change.messages) {
        await receiveOfficialMessage(session, account.companyId, message);
      }
    }
  }
};

export const startOfficialQueue = (): void => {
  getOfficialQueue().process(5, job =>
    processOfficialWebhook(job.data.payload)
  );
};
