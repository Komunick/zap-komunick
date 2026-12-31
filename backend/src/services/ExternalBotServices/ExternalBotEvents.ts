import BullQueue, { Job } from "bull";
import axios from "axios";
import { lookup } from "dns/promises";
import { decryptCredential } from "../../helpers/CredentialCipher";
import { getWhatsAppHttpAgent } from "../../helpers/WhatsAppProxyAgent";
import {
  EXTERNAL_BOT_ATTEMPTS,
  EXTERNAL_BOT_OPTIONS_TTL_SECONDS,
  EXTERNAL_BOT_TIMEOUT_MS,
  ExternalBotEventName,
  ExternalBotIncoming,
  ExternalBotOption,
  buildExternalBotEvent,
  externalBotRetryDelay,
  isExternalBotActive,
  isPrivateAddress,
  signExternalBotBody
} from "../../helpers/ExternalBotRules";
import { cacheLayer } from "../../libs/cache";
import Company from "../../models/Company";
import Contact from "../../models/Contact";
import ExternalBot from "../../models/ExternalBot";
import Ticket from "../../models/Ticket";
import { logger } from "../../utils/logger";
import ShowTicketService from "../TicketServices/ShowTicketService";
import ShowWhatsAppService from "../WhatsappService/ShowWhatsAppService";

// Zap Komunick: events that go from the SuperChat to the external robot of a
// connection (docs/PRD.md, RF-037). Each event is a Bull job: the robot has
// 10 s to acknowledge it, with two more tries 5 s and 30 s later. When a
// message of the client is never acknowledged, the ticket leaves the robot and
// gets the sector menu, so the client is never left without an answer.

interface EventJob {
  companyId: number;
  whatsappId: number;
  ticketId: number;
  evento: ExternalBotEventName;
  body: string;
}

const production = process.env.NODE_ENV === "production";
const MAX_RESPONSE_BYTES = 64 * 1024;

// Created on first use: importing this module (the listener and the ticket
// update do) must not open a Redis connection, or tests never exit.
let queue: BullQueue.Queue<EventJob> | null = null;

export const getExternalBotQueue = (): BullQueue.Queue<EventJob> => {
  if (!queue) {
    queue = new BullQueue<EventJob>(
      "ExternalBotEvents",
      process.env.REDIS_URI || "",
      {
        settings: {
          backoffStrategies: {
            externalBot: (attemptsMade: number) =>
              externalBotRetryDelay(attemptsMade)
          }
        }
      }
    );
  }
  return queue;
};

export const externalBotKeyName = (
  whatsappId: number
): `externalBot:${number}` => `externalBot:${whatsappId}`;

// ---- options of the robot's last message ----------------------------------

const optionsKey = (ticketId: number): string =>
  `external-bot-options:${ticketId}`;

export const saveExternalBotOptions = async (
  ticketId: number,
  options: ExternalBotOption[]
): Promise<void> => {
  await cacheLayer.set(
    optionsKey(ticketId),
    JSON.stringify(options),
    "EX",
    EXTERNAL_BOT_OPTIONS_TTL_SECONDS
  );
};

export const readExternalBotOptions = async (
  ticketId: number
): Promise<ExternalBotOption[]> => {
  try {
    const value = await cacheLayer.get(optionsKey(ticketId));
    const options = value ? JSON.parse(value) : [];
    return Array.isArray(options) ? options : [];
  } catch (err) {
    logger.warn(
      { ticketId, message: (err as Error)?.message },
      "External robot: could not read the last options"
    );
    return [];
  }
};

export const clearExternalBotOptions = async (
  ticketId: number
): Promise<void> => {
  try {
    await cacheLayer.del(optionsKey(ticketId));
  } catch (err) {
    logger.warn(
      { ticketId, message: (err as Error)?.message },
      "External robot: could not clear the last options"
    );
  }
};

// ---- what happens when the robot does not answer --------------------------

type Fallback = (ticket: Ticket, sendMenu: boolean) => Promise<void>;
let fallback: Fallback | null = null;

/**
 * The sector menu lives in wbotMessageListener, which also calls the robot;
 * the listener registers it here instead of this module importing it.
 */
export const setExternalBotFallback = (fn: Fallback): void => {
  fallback = fn;
};

const giveUp = async ({ companyId, ticketId }: EventJob): Promise<void> => {
  const [released] = await Ticket.update(
    { externalBot: false },
    { where: { id: ticketId, companyId, externalBot: true } }
  );
  if (!released) return;
  await clearExternalBotOptions(ticketId);
  if (!fallback) return;
  const ticket = await ShowTicketService(ticketId, companyId);
  // the sector menu is for a ticket without sector and without attendant; one
  // that has them (KOM-539, KOM-540) only leaves the robot
  const sendMenu =
    ticket.status === "pending" && !ticket.queueId && !ticket.userId;
  await fallback(ticket, sendMenu);
};

// ---- delivery --------------------------------------------------------------

const assertPublicDestination = async (url: string): Promise<void> => {
  if (!production) return;
  const { hostname } = new URL(url);
  const addresses = await lookup(hostname.replace(/^\[|\]$/g, ""), {
    all: true
  });
  if (!addresses.length || addresses.some(a => isPrivateAddress(a.address))) {
    throw new Error("ERR_EXTERNAL_BOT_PRIVATE_DESTINATION");
  }
};

const deliver = async (data: EventJob): Promise<void> => {
  const bot = await ExternalBot.findOne({
    where: { companyId: data.companyId, whatsappId: data.whatsappId }
  });
  if (!isExternalBotActive(bot)) {
    throw new Error("ERR_EXTERNAL_BOT_INACTIVE");
  }
  const key = decryptCredential(
    data.companyId,
    externalBotKeyName(data.whatsappId),
    bot.keyEncrypted
  );
  // Where only the egress proxy has a route out (deploy/arm04), the backend
  // cannot even resolve the name. The proxy takes the check over: it accepts
  // only the robot hosts on its list and connects to the public address it
  // resolved itself.
  const httpsAgent = getWhatsAppHttpAgent();
  if (!httpsAgent) await assertPublicDestination(bot.url);
  await axios.post(bot.url, data.body, {
    // the proxy is the agent: axios must not read HTTP(S)_PROXY on its own
    ...(httpsAgent ? { httpsAgent, proxy: false as const } : {}),
    headers: {
      "Content-Type": "application/json",
      "X-SuperChat-Assinatura": signExternalBotBody(data.body, key)
    },
    timeout: EXTERNAL_BOT_TIMEOUT_MS,
    maxRedirects: 0,
    maxContentLength: MAX_RESPONSE_BYTES,
    responseType: "text",
    transformRequest: [(body: string) => body],
    validateStatus: status => status >= 200 && status < 300
  });
};

const processEvent = async (job: Job<EventJob>): Promise<void> => {
  try {
    await deliver(job.data);
  } catch (err) {
    const error = err as {
      message?: string;
      code?: string;
      response?: { status?: number };
    };
    const last = job.attemptsMade + 1 >= (job.opts.attempts || 1);
    // never the content of the message, the key or the address
    logger.warn(
      {
        ticketId: job.data.ticketId,
        whatsappId: job.data.whatsappId,
        evento: job.data.evento,
        attempt: job.attemptsMade + 1,
        status: error.response?.status,
        code: error.code || error.message
      },
      "External robot did not acknowledge the event"
    );
    if (last && job.data.evento === "mensagem") {
      await giveUp(job.data).catch(fallbackError =>
        logger.error(
          {
            ticketId: job.data.ticketId,
            message: (fallbackError as Error)?.message
          },
          "External robot: could not send the sector menu after the failure"
        )
      );
    }
    throw err;
  }
};

export const startExternalBotQueue = (): void => {
  getExternalBotQueue().process(10, processEvent);
};

// ---- building the events ---------------------------------------------------

export const notifyExternalBot = async (
  ticket: Ticket,
  evento: ExternalBotEventName,
  message?: { id: string } & ExternalBotIncoming
): Promise<void> => {
  const whatsapp = await ShowWhatsAppService(ticket.whatsappId, {
    companyId: ticket.companyId
  });
  if (!whatsapp) return;
  const contact =
    ticket.contact ||
    (await Contact.findOne({
      where: { id: ticket.contactId, companyId: ticket.companyId }
    }));
  // the niche and the data of the company go in every event (RF-044)
  const company = await Company.findByPk(ticket.companyId, {
    attributes: ["id", "name", "robotProfile", "robotFlow"]
  });
  const event = buildExternalBotEvent({
    evento,
    connection: { id: whatsapp.id, channel: whatsapp.channel || "whatsapp" },
    ticketId: ticket.id,
    contact: { number: contact?.number || "", name: contact?.name || "" },
    company: {
      id: ticket.companyId,
      name: company?.name || "",
      robotProfile: company?.robotProfile,
      robotFlow: company?.robotFlow
    },
    queues: (whatsapp.queues || []).map(queue => ({
      id: queue.id,
      name: queue.name
    })),
    message: message && {
      id: message.id,
      type: message.type,
      text: message.text,
      optionId: message.optionId,
      typed: message.typed
    }
  });
  await getExternalBotQueue().add(
    {
      companyId: ticket.companyId,
      whatsappId: whatsapp.id,
      ticketId: ticket.id,
      evento,
      body: JSON.stringify(event)
    },
    {
      attempts: EXTERNAL_BOT_ATTEMPTS,
      backoff: { type: "externalBot" },
      removeOnComplete: true,
      removeOnFail: true
    }
  );
};

/**
 * An attendant or an administrator took the ticket from the robot (accept,
 * transfer or close). The flag goes off in the same update; this tells the
 * robot to stop. A failure here must not undo what the person did.
 */
export const notifyExternalBotLeave = async (
  ticket: Ticket,
  evento: ExternalBotEventName | null
): Promise<void> => {
  if (!evento) return;
  try {
    await clearExternalBotOptions(ticket.id);
    await notifyExternalBot(ticket, evento);
  } catch (err) {
    logger.warn(
      { ticketId: ticket.id, evento, message: (err as Error)?.message },
      "External robot: could not queue the leave event"
    );
  }
};
