import { createHash, createHmac, randomBytes, randomUUID } from "crypto";
import { isIP } from "net";
import AppError from "../errors/AppError";
import { robotProfileForEvent } from "./RobotProfileRules";
import { robotBlockWithFlow } from "./RobotFlowRules";

// Zap Komunick: rules of the external robot of a connection (docs/PRD.md,
// RF-037; contract in docs/specs/api-oficial-meta-e-robo-externo.md). Pure
// functions: services only load data and apply what is decided here.

export const EXTERNAL_BOT_LIMITS = {
  maxOptions: 10,
  titleMax: 24,
  descriptionMax: 72,
  optionIdMax: 200,
  listLabelMax: 20,
  textMax: 4096,
  summaryMax: 4000,
  urlMax: 2000
};

/** The robot has this long to acknowledge an event. */
export const EXTERNAL_BOT_TIMEOUT_MS = 10_000;
/** First try plus two retries, 5 s and 30 s apart. */
export const EXTERNAL_BOT_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [5_000, 30_000];
/** How long the options of the robot's last message stay answerable. */
export const EXTERNAL_BOT_OPTIONS_TTL_SECONDS = 24 * 60 * 60;

export type ExternalBotEventName =
  "mensagem" | "atendimento_assumido" | "atendimento_encerrado";

export type ExternalBotMessageType =
  | "texto"
  | "opcao"
  | "audio"
  | "imagem"
  | "video"
  | "documento"
  | "localizacao"
  | "outro";

export interface ExternalBotOption {
  id: string;
  titulo: string;
  descricao?: string;
}

export interface ExternalBotSettings {
  url?: string | null;
  keyHash?: string | null;
  keyEncrypted?: string | null;
}

/**
 * Which tickets of the connection the robot takes. "new": only a ticket
 * without sector and without attendant, as before. "waiting": every waiting
 * ticket, with or without sector or attendant, until an attendant accepts it
 * (KOM-622). "all": every waiting or open ticket, with or without sector or
 * attendant (KOM-539).
 */
export const EXTERNAL_BOT_SCOPES = ["new", "waiting", "all"] as const;
export type ExternalBotScope = (typeof EXTERNAL_BOT_SCOPES)[number];

const isExternalBotScope = (value: unknown): value is ExternalBotScope =>
  EXTERNAL_BOT_SCOPES.includes(value as ExternalBotScope);

/** A stored value the code does not know counts as the default. */
export const readExternalBotScope = (value: unknown): ExternalBotScope =>
  isExternalBotScope(value) ? value : "new";

export function normalizeExternalBotScope(value: unknown): ExternalBotScope {
  if (isExternalBotScope(value)) return value;
  return fail("ERR_EXTERNAL_BOT_SCOPE", 400);
}

const fail = (code: string, status = 422): never => {
  throw new AppError(code, status);
};

const isPrivateIPv4 = (host: string): boolean => {
  const [a, b] = host.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
};

const isPrivateIPv6 = (host: string): boolean => {
  const h = host.toLowerCase();
  return (
    h === "::1" ||
    h === "::" ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80") ||
    h.startsWith("::ffff:")
  );
};

/** Address of the server's own network (loopback, private, link-local). */
export const isPrivateAddress = (address: string): boolean => {
  const host = address.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host) === 4) return isPrivateIPv4(host);
  if (isIP(host) === 6) return isPrivateIPv6(host);
  return false;
};

const isLocalHostname = (hostname: string): boolean => {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (isIP(host)) return isPrivateAddress(host);
  // a bare name ("backend", "redis") is a service of the private network
  return !host.includes(".");
};

/**
 * Address of the robot. Empty turns the robot off (null). Only https, without
 * credentials in the address. Outside production http://localhost is also
 * accepted, for a robot running on the developer's machine. In production the
 * address cannot point to the private network of the server.
 */
export function normalizeExternalBotUrl(
  value: unknown,
  production: boolean
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return fail("ERR_EXTERNAL_BOT_URL", 400);
  const text = value.trim();
  if (!text) return null;
  if (text.length > EXTERNAL_BOT_LIMITS.urlMax) {
    return fail("ERR_EXTERNAL_BOT_URL", 400);
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return fail("ERR_EXTERNAL_BOT_URL", 400);
  }
  if (url.username || url.password) return fail("ERR_EXTERNAL_BOT_URL", 400);
  const local = isLocalHostname(url.hostname);
  if (url.protocol === "https:") {
    if (production && local) return fail("ERR_EXTERNAL_BOT_URL", 400);
    return url.toString();
  }
  if (url.protocol === "http:" && !production && local) {
    return url.toString();
  }
  return fail("ERR_EXTERNAL_BOT_URL", 400);
}

export const isExternalBotActive = (
  settings: ExternalBotSettings | null | undefined
): boolean =>
  !!settings?.url && !!settings?.keyHash && !!settings?.keyEncrypted;

export interface HandleInput {
  botActive: boolean;
  isGroup: boolean;
  fromMe: boolean;
  disableBot: boolean;
  status: string;
  queueId?: number | null;
  userId?: number | null;
  /** the ticket is already with the robot */
  externalBot?: boolean | null;
  /** an attendant handed the accepted ticket to the robot (KOM-540) */
  handover?: boolean | null;
  /** the sector menu is running (ticket.chatbot) */
  chatbot?: boolean | null;
  /** the ticket waits in the general triage */
  generalTriageStartedAt?: Date | string | null;
  /** which tickets the robot of the connection takes (KOM-539, KOM-622) */
  scope?: string | null;
}

/**
 * The robot takes the conversation in the place of the sector menu: a message
 * of the client on a connection with an active robot, in a ticket that is not
 * a group. With the scope "new" (the default) the ticket has no sector and no
 * attendant. With the scope "waiting" any waiting ticket goes to the robot,
 * and the accept of an attendant takes it from the robot (KOM-622). With the
 * scope "all" any waiting or open ticket goes to the robot (KOM-539), and a
 * ticket an attendant handed to the robot stays with it under any scope
 * (KOM-540). Either way, a ticket that is already in the sector menu or in the
 * general triage stays there: that is where it goes when the robot fails, and
 * the answer of the client to the menu must reach the menu, not the robot
 * again.
 */
export const shouldExternalBotHandle = (input: HandleInput): boolean => {
  if (!input.botActive || input.isGroup || input.fromMe || input.disableBot) {
    return false;
  }
  const inMenu =
    !input.externalBot && (!!input.chatbot || !!input.generalTriageStartedAt);
  if (inMenu) return false;
  const handedOver = !!input.externalBot && !!input.handover;
  const scope = readExternalBotScope(input.scope);
  if (handedOver || scope === "all") {
    return input.status === "pending" || input.status === "open";
  }
  if (scope === "waiting") return input.status === "pending";
  return input.status === "pending" && !input.queueId && !input.userId;
};

export interface SingleQueueInput {
  botActive: boolean;
  /** queues linked to the connection */
  queueCount: number;
  isGroup: boolean;
  fromMe: boolean;
  disableBot: boolean;
}

/**
 * Whether a new ticket of the client starts without the only queue of the
 * connection. A single-queue connection puts a new ticket straight into its
 * queue, and the robot only takes tickets without a queue, so it never got a
 * message there (KOM-538). With the robot on, the ticket starts without a
 * queue: the robot takes it and forwards it at the end of its triage.
 * Groups, messages from the company and contacts with the robot turned off
 * keep the queue, as before.
 */
export const robotTakesSingleQueueTicket = (input: SingleQueueInput): boolean =>
  input.botActive &&
  input.queueCount === 1 &&
  !input.isGroup &&
  !input.fromMe &&
  !input.disableBot;

const MESSAGE_TYPES: Record<string, ExternalBotMessageType> = {
  conversation: "texto",
  extendedTextMessage: "texto",
  buttonsResponseMessage: "texto",
  listResponseMessage: "texto",
  templateButtonReplyMessage: "texto",
  audioMessage: "audio",
  voiceMessage: "audio",
  imageMessage: "imagem",
  videoMessage: "video",
  documentMessage: "documento",
  documentWithCaptionMessage: "documento",
  locationMessage: "localizacao",
  liveLocationMessage: "localizacao"
};

/** Type of the message in the contract, from the WhatsApp message type. */
export const externalBotMessageType = (
  msgType: string | null | undefined
): ExternalBotMessageType => MESSAGE_TYPES[msgType || ""] || "outro";

/**
 * Text of the client's message that still waits for an answer when the ticket
 * is handed to the robot (KOM-540). Null when the last message is not from the
 * client or is not a text: the robot then starts at the next message.
 */
export const externalBotPendingText = (
  message:
    | {
        fromMe?: boolean;
        isDeleted?: boolean;
        body?: string | null;
        dataJson?: string | null;
      }
    | null
    | undefined
): string | null => {
  if (!message || message.fromMe || message.isDeleted) return null;
  const body = (message.body || "").trim();
  if (!body) return null;
  try {
    const content = JSON.parse(message.dataJson || "{}")?.message || {};
    const inner = content.ephemeralMessage?.message || content;
    return Object.keys(inner).some(
      key => externalBotMessageType(key) === "texto"
    )
      ? body
      : null;
  } catch {
    return null;
  }
};

const normalizeWords = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const KEYCAP = /^(\d{1,2})️?⃣$/u;

/**
 * Option picked by the client in a channel without buttons: the number shown
 * next to it ("2", "[ 2 ]", "2.", "2️⃣") or its title, ignoring case, accents
 * and punctuation. Anything else is free text.
 */
export function matchExternalBotOption(
  text: string | null | undefined,
  options: ExternalBotOption[] | null | undefined
): ExternalBotOption | null {
  if (!text || !options?.length) return null;
  const raw = text.trim();
  const keycap = raw.match(KEYCAP);
  const number = keycap
    ? keycap[1]
    : raw.match(/^\*?\[?\s*(\d{1,2})\s*\]?\*?\s*[.)-]?$/)?.[1];
  if (number) {
    const index = Number(number) - 1;
    return options[index] || null;
  }
  const words = normalizeWords(raw);
  if (!words) return null;
  return (
    options.find(option => normalizeWords(option.titulo) === words) || null
  );
}

export interface ExternalBotIncoming {
  type: ExternalBotMessageType;
  text: string;
  optionId: string | null;
  /** what the client wrote, when the option came from a text and not a tap */
  typed?: string;
}

/**
 * What the robot receives for a message of the client. A text that picks one
 * of the robot's last options goes as "opcao", with the title of the option
 * as text; media goes only as its type, with the caption when there is one.
 * The options stay valid after the robot asks something else, and only the
 * robot knows if "2" answers that question: what was typed goes too (KOM-676).
 */
export function externalBotIncoming(
  msgType: string | null | undefined,
  text: string | null | undefined,
  options: ExternalBotOption[] | null | undefined,
  // the official channel says which button or list row was picked (RF-036)
  selectedId?: string | null
): ExternalBotIncoming {
  const type = externalBotMessageType(msgType);
  const body = (text || "").trim();
  const byId = selectedId
    ? options?.find(option => option.id === selectedId) || null
    : null;
  const picked =
    byId || (type === "texto" ? matchExternalBotOption(body, options) : null);
  if (picked)
    return {
      type: "opcao",
      text: picked.titulo,
      optionId: picked.id,
      ...(byId ? {} : { typed: body })
    };
  return { type, text: body, optionId: null };
}

const requireText = (
  value: unknown,
  max: number,
  code: string,
  required: boolean
): string | undefined => {
  if (value === undefined || value === null) {
    return required ? fail(code) : undefined;
  }
  if (typeof value !== "string") return fail(code);
  const text = value.trim();
  if (!text) return required ? fail(code) : undefined;
  if (text.length > max) return fail(code);
  return text;
};

export interface ExternalBotReply {
  text: string;
  options: ExternalBotOption[];
  listLabel?: string;
}

/** Body of POST /api/robo/atendimentos/:id/mensagens. */
export function parseExternalBotReply(body: unknown): ExternalBotReply {
  const data = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const text = requireText(
    data.texto,
    EXTERNAL_BOT_LIMITS.textMax,
    "ERR_EXTERNAL_BOT_INVALID_TEXT",
    true
  );
  const listLabel = requireText(
    data.rotuloLista,
    EXTERNAL_BOT_LIMITS.listLabelMax,
    "ERR_EXTERNAL_BOT_INVALID_OPTION",
    false
  );
  if (data.opcoes === undefined || data.opcoes === null) {
    return { text, options: [], listLabel };
  }
  if (!Array.isArray(data.opcoes))
    return fail("ERR_EXTERNAL_BOT_INVALID_OPTION");
  if (data.opcoes.length > EXTERNAL_BOT_LIMITS.maxOptions) {
    return fail("ERR_EXTERNAL_BOT_TOO_MANY_OPTIONS");
  }
  const ids = new Set<string>();
  const options = data.opcoes.map(item => {
    const option = (item && typeof item === "object" ? item : {}) as Record<
      string,
      unknown
    >;
    const id = requireText(
      option.id,
      EXTERNAL_BOT_LIMITS.optionIdMax,
      "ERR_EXTERNAL_BOT_INVALID_OPTION",
      true
    );
    if (ids.has(id)) return fail("ERR_EXTERNAL_BOT_INVALID_OPTION");
    ids.add(id);
    const titulo = requireText(
      option.titulo,
      EXTERNAL_BOT_LIMITS.titleMax,
      "ERR_EXTERNAL_BOT_INVALID_OPTION",
      true
    );
    const descricao = requireText(
      option.descricao,
      EXTERNAL_BOT_LIMITS.descriptionMax,
      "ERR_EXTERNAL_BOT_INVALID_OPTION",
      false
    );
    return descricao ? { id, titulo, descricao } : { id, titulo };
  });
  return { text, options, listLabel };
}

/**
 * The robot's message for a channel without buttons: the text and then one
 * numbered line per option, in the style of the sector menu.
 */
export function formatExternalBotText(
  text: string,
  options: ExternalBotOption[]
): string {
  if (!options.length) return text;
  const lines = options.map((option, index) => {
    const description = option.descricao ? ` (${option.descricao})` : "";
    return `*[ ${index + 1} ]* - ${option.titulo}${description}`;
  });
  return `${text}\n\n${lines.join("\n")}`;
}

export interface ExternalBotForward {
  queueId: number;
  summary: string;
  message?: string;
}

/** Body of POST /api/robo/atendimentos/:id/encaminhar. */
export function parseExternalBotForward(
  body: unknown,
  allowedQueueIds: number[]
): ExternalBotForward {
  const data = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const queueId = Number(data.setorId);
  if (
    !Number.isSafeInteger(queueId) ||
    queueId <= 0 ||
    !allowedQueueIds.includes(queueId)
  ) {
    return fail("ERR_EXTERNAL_BOT_INVALID_QUEUE");
  }
  const summary = requireText(
    data.resumo,
    EXTERNAL_BOT_LIMITS.summaryMax,
    "ERR_EXTERNAL_BOT_INVALID_SUMMARY",
    true
  );
  const message = requireText(
    data.mensagem,
    EXTERNAL_BOT_LIMITS.textMax,
    "ERR_EXTERNAL_BOT_INVALID_TEXT",
    false
  );
  return message ? { queueId, summary, message } : { queueId, summary };
}

/** Body of POST /api/robo/atendimentos/:id/encerrar. */
export function parseExternalBotClose(body: unknown): { message?: string } {
  const data = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  const message = requireText(
    data.mensagem,
    EXTERNAL_BOT_LIMITS.textMax,
    "ERR_EXTERNAL_BOT_INVALID_TEXT",
    false
  );
  return message ? { message } : {};
}

/** New robot key, shown once to the administrator. */
export const generateExternalBotKey = (): string =>
  `scr_${randomBytes(32).toString("base64url")}`;

/** What is stored to find the connection of a robot call. */
export const hashExternalBotKey = (key: string): string =>
  createHash("sha256").update(key, "utf8").digest("hex");

/** Key of "Authorization: Bearer <key>", or null. */
export function readExternalBotKey(header: unknown): string | null {
  if (typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(scr_[A-Za-z0-9_-]{20,100})$/);
  return match ? match[1] : null;
}

/** Value of X-SuperChat-Assinatura for the exact body sent to the robot. */
export const signExternalBotBody = (body: string, key: string): string =>
  `sha256=${createHmac("sha256", key).update(body, "utf8").digest("hex")}`;

export interface ExternalBotEventInput {
  evento: ExternalBotEventName;
  connection: { id: number; channel: string };
  ticketId: number;
  contact: { number: string; name: string };
  /** The company of the ticket, with its robot profile (RF-044). */
  company: {
    id: number;
    name: string;
    robotProfile?: unknown;
    /** The flow the company built in the "Robô" page (KOM-631). */
    robotFlow?: unknown;
  };
  queues: { id: number; name: string }[];
  message?: {
    id: string;
    type: ExternalBotMessageType;
    text: string;
    optionId?: string | null;
    typed?: string;
  };
  now?: Date;
  eventId?: string;
}

/** Event in the format of the contract. */
export function buildExternalBotEvent(
  input: ExternalBotEventInput
): Record<string, unknown> {
  const event: Record<string, unknown> = {
    evento: input.evento,
    id: input.eventId || `evt_${randomUUID()}`,
    enviadoEm: (input.now || new Date()).toISOString(),
    conexao: { id: input.connection.id, canal: input.connection.channel },
    atendimento: { id: input.ticketId },
    contato: { numero: input.contact.number, nome: input.contact.name },
    empresa: {
      id: input.company.id,
      nome: input.company.name,
      robo: robotBlockWithFlow(
        robotProfileForEvent(input.company.robotProfile),
        input.company.robotFlow
      )
    },
    setores: input.queues.map(queue => ({ id: queue.id, nome: queue.name }))
  };
  if (input.evento === "mensagem" && input.message) {
    event.mensagem = {
      id: input.message.id,
      tipo: input.message.type,
      texto: input.message.text,
      opcaoId: input.message.optionId ?? null,
      ...(input.message.typed ? { digitado: input.message.typed } : {})
    };
  }
  return event;
}

/** Wait before the next try, by the number of tries already made. */
export const externalBotRetryDelay = (attemptsMade: number): number =>
  RETRY_DELAYS_MS[Math.max(0, attemptsMade - 1)] ??
  RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];

export interface LeaveInput {
  externalBot: boolean;
  status?: string;
  queueId?: number | null;
  userId?: number | null;
}

/**
 * An attendant or an administrator changed a ticket that is with the robot:
 * closing it ends the robot's conversation, accepting or sending it to a
 * sector or a person takes it from the robot. Anything else keeps the robot.
 */
export function externalBotLeaveEvent(
  input: LeaveInput
): ExternalBotEventName | null {
  if (!input.externalBot) return null;
  if (input.status === "closed") return "atendimento_encerrado";
  if (input.status === "open" || input.queueId || input.userId) {
    return "atendimento_assumido";
  }
  return null;
}

/**
 * Hours (decided by the owner, 03/12/2026): with the company hours, the hours
 * rule runs before the robot, so the robot gets nothing outside them. With
 * hours per sector there are no company hours and the robot works at any
 * hour, like the sector menu; a forward to a sector outside its hours gets
 * that sector's out-of-hours message right away, as picking it in the menu.
 */
export const externalBotForwardOutOfHours = (
  scheduleType: string,
  schedule: { inActivity: boolean } | null | undefined
): boolean => scheduleType === "queue" && schedule?.inActivity === false;
