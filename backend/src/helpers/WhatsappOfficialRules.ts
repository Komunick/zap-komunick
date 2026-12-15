import { createHmac, timingSafeEqual } from "crypto";
import AppError from "../errors/AppError";
import { ExternalBotOption } from "./ExternalBotRules";

// Zap Komunick: rules of the WhatsApp channel through the official Meta API
// (docs/PRD.md, RF-036; docs/specs/api-oficial-meta-e-robo-externo.md, part
// A). Pure functions: the services fetch the data and apply the result.

export const OFFICIAL_GRAPH_VERSION = "v26.0";
export const OFFICIAL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const OFFICIAL_LIMITS = {
  buttons: 3,
  buttonTitleMax: 20,
  listRows: 10,
  rowTitleMax: 24,
  rowDescriptionMax: 72,
  listLabelMax: 20,
  interactiveBodyMax: 1024,
  captionMax: 1024
};
/** Meta error for free text after the 24-hour window. */
export const OFFICIAL_WINDOW_ERROR_CODE = 131047;
export const OFFICIAL_WINDOW_CLOSED = "ERR_WHATSAPP_OFFICIAL_WINDOW_CLOSED";

const JID_SUFFIX = "@s.whatsapp.net";

export const officialGraphVersion = (value?: string | null): string =>
  /^v\d{1,3}\.\d$/.test(value || "") ? value : OFFICIAL_GRAPH_VERSION;

// ---- webhook -------------------------------------------------------------

/** X-Hub-Signature-256: HMAC-SHA256 of the raw body with the app secret. */
export function verifyMetaSignature(
  rawBody: unknown,
  header: unknown,
  appSecret: string | null | undefined
): boolean {
  if (!appSecret || !Buffer.isBuffer(rawBody) || typeof header !== "string") {
    return false;
  }
  const match = header.match(/^sha256=([0-9a-f]{64})$/i);
  if (!match) return false;
  const expected = Uint8Array.from(
    createHmac("sha256", appSecret).update(Uint8Array.from(rawBody)).digest()
  );
  const given = Uint8Array.from(Buffer.from(match[1], "hex"));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const sameText = (a: string, b: string): boolean => {
  const left = Uint8Array.from(Buffer.from(a));
  const right = Uint8Array.from(Buffer.from(b));
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Subscription check of the webhook: the challenge goes back only when the
 * token matches the one of the installation.
 */
export function officialWebhookChallenge(
  query: Record<string, unknown>,
  verifyToken: string | null | undefined
): string | null {
  const mode = query["hub.mode"];
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (
    !verifyToken ||
    mode !== "subscribe" ||
    typeof token !== "string" ||
    typeof challenge !== "string" ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(challenge)
  ) {
    return null;
  }
  return sameText(token, verifyToken) ? challenge : null;
}

export type OfficialMediaKind =
  "image" | "audio" | "video" | "document" | "sticker";

export interface OfficialMedia {
  id: string;
  mimeType: string;
  filename?: string;
  caption?: string;
  voice?: boolean;
  animated?: boolean;
}

export interface OfficialContactCard {
  name: string;
  phones: { phone: string; waId?: string }[];
}

export interface OfficialInbound {
  id: string;
  from: string;
  timestamp: number;
  name: string;
  type: string;
  contextId?: string;
  text?: string;
  mediaKind?: OfficialMediaKind;
  media?: OfficialMedia;
  reply?: { id: string; title: string };
  location?: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  };
  contacts?: OfficialContactCard[];
  reaction?: { messageId: string; emoji: string };
}

export interface OfficialStatus {
  id: string;
  status: string;
  timestamp: number;
  error?: { code: number | null; title: string; message: string };
}

export interface OfficialChange {
  phoneNumberId: string;
  messages: OfficialInbound[];
  statuses: OfficialStatus[];
}

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const asText = (value: unknown, max = 4096): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;
const asDigits = (value: unknown): string | undefined =>
  typeof value === "string" && /^\d{5,32}$/.test(value) ? value : undefined;
const asNumber = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed)
    ? parsed
    : undefined;
};

const MEDIA_KINDS: OfficialMediaKind[] = [
  "image",
  "audio",
  "video",
  "document",
  "sticker"
];

const parseMedia = (value: unknown): OfficialMedia | null => {
  const media = asObject(value);
  const id = asText(media.id, 256);
  const mimeType = asText(media.mime_type, 256);
  if (!id || !mimeType) return null;
  return {
    id,
    mimeType,
    filename: asText(media.filename, 255),
    caption: asText(media.caption),
    voice: media.voice === true,
    animated: media.animated === true
  };
};

const parseContactCards = (value: unknown): OfficialContactCard[] =>
  asArray(value)
    .map(item => {
      const card = asObject(item);
      const name = asText(asObject(card.name).formatted_name, 255) || "";
      const phones = asArray(card.phones)
        .map(phone => {
          const data = asObject(phone);
          return {
            phone: asText(data.phone, 64) || "",
            waId: asDigits(data.wa_id)
          };
        })
        .filter(phone => phone.phone || phone.waId);
      return { name, phones };
    })
    .filter(card => card.name || card.phones.length);

const parseInbound = (
  value: unknown,
  names: Map<string, string>
): OfficialInbound | null => {
  const data = asObject(value);
  const id = asText(data.id, 256);
  const from = asDigits(data.from);
  const type = asText(data.type, 64);
  if (!id || !from || !type) return null;
  const message: OfficialInbound = {
    id,
    from,
    timestamp: asNumber(data.timestamp) || Math.floor(Date.now() / 1000),
    name: names.get(from) || "",
    type,
    contextId: asText(asObject(data.context).id, 256)
  };

  if (type === "text") {
    message.text = asText(asObject(data.text).body);
  } else if (MEDIA_KINDS.includes(type as OfficialMediaKind)) {
    const media = parseMedia(data[type]);
    if (!media) return null;
    message.mediaKind = type as OfficialMediaKind;
    message.media = media;
  } else if (type === "interactive") {
    const interactive = asObject(data.interactive);
    const picked = asObject(interactive.button_reply || interactive.list_reply);
    const replyId = asText(picked.id, 256);
    const title = asText(picked.title, 256);
    if (!replyId || !title) return null;
    message.reply = { id: replyId, title };
  } else if (type === "button") {
    const button = asObject(data.button);
    const title = asText(button.text, 256);
    if (!title) return null;
    message.reply = { id: asText(button.payload, 256) || title, title };
  } else if (type === "location") {
    const location = asObject(data.location);
    const latitude = asNumber(location.latitude);
    const longitude = asNumber(location.longitude);
    if (latitude === undefined || longitude === undefined) return null;
    message.location = {
      latitude,
      longitude,
      name: asText(location.name, 1024),
      address: asText(location.address, 1024)
    };
  } else if (type === "contacts") {
    message.contacts = parseContactCards(data.contacts);
    if (!message.contacts.length) return null;
  } else if (type === "reaction") {
    const reaction = asObject(data.reaction);
    const messageId = asText(reaction.message_id, 256);
    if (!messageId) return null;
    message.reaction = { messageId, emoji: asText(reaction.emoji, 64) || "" };
  }
  return message;
};

const parseStatus = (value: unknown): OfficialStatus | null => {
  const data = asObject(value);
  const id = asText(data.id, 256);
  const status = asText(data.status, 32);
  if (!id || !status) return null;
  const parsed: OfficialStatus = {
    id,
    status,
    timestamp: asNumber(data.timestamp) || Math.floor(Date.now() / 1000)
  };
  const error = asObject(asArray(data.errors)[0]);
  if (Object.keys(error).length) {
    parsed.error = {
      code: asNumber(error.code) ?? null,
      title: asText(error.title, 1024) || "",
      message:
        asText(asObject(error.error_data).details, 1024) ||
        asText(error.message, 1024) ||
        asText(error.title, 1024) ||
        ""
    };
  }
  return parsed;
};

/** Messages and delivery statuses of a webhook call, by phone number id. */
export function parseOfficialWebhook(payload: unknown): OfficialChange[] {
  const body = asObject(payload);
  if (body.object !== "whatsapp_business_account") return [];
  const changes: OfficialChange[] = [];
  asArray(body.entry).forEach(entry => {
    asArray(asObject(entry).changes).forEach(item => {
      const change = asObject(item);
      if (change.field !== "messages") return;
      const value = asObject(change.value);
      const phoneNumberId = asDigits(asObject(value.metadata).phone_number_id);
      if (!phoneNumberId) return;
      const names = new Map<string, string>();
      asArray(value.contacts).forEach(contact => {
        const data = asObject(contact);
        const waId = asDigits(data.wa_id);
        const name = asText(asObject(data.profile).name, 255);
        if (waId && name) names.set(waId, name);
      });
      changes.push({
        phoneNumberId,
        messages: asArray(value.messages)
          .map(message => parseInbound(message, names))
          .filter(Boolean),
        statuses: asArray(value.statuses).map(parseStatus).filter(Boolean)
      });
    });
  });
  return changes;
}

// ---- inbound: the shape the message listener already understands ---------

const vcard = (card: OfficialContactCard): string =>
  [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${card.name};;;`,
    `FN:${card.name}`,
    ...card.phones.map(phone =>
      phone.waId
        ? `TEL;type=CELL;waid=${phone.waId}:${phone.phone || phone.waId}`
        : `TEL;type=CELL:${phone.phone}`
    ),
    "END:VCARD"
  ].join("\n");

const MEDIA_MESSAGE: Record<OfficialMediaKind, string> = {
  image: "imageMessage",
  audio: "audioMessage",
  video: "videoMessage",
  document: "documentMessage",
  sticker: "stickerMessage"
};

/**
 * The inbound message in the shape of a Baileys message, so it follows the
 * flow of today (contact, ticket, sector menu, general triage, robot, hours).
 * The media keeps the Meta id, downloaded later by the official session.
 * Returns null for what the SuperChat does not show (unsupported types).
 */
export function officialToWAMessage(message: OfficialInbound): Json | null {
  const remoteJid = `${message.from}${JID_SUFFIX}`;
  const contextInfo = message.contextId
    ? { stanzaId: message.contextId }
    : undefined;
  let content: Json | null = null;

  if (message.type === "text" && message.text !== undefined) {
    content = contextInfo
      ? { extendedTextMessage: { text: message.text, contextInfo } }
      : { conversation: message.text };
  } else if (message.reply) {
    content = {
      extendedTextMessage: { text: message.reply.title, contextInfo }
    };
  } else if (message.media && message.mediaKind) {
    const { media } = message;
    content = {
      [MEDIA_MESSAGE[message.mediaKind]]: {
        mimetype: media.mimeType,
        caption: media.caption,
        fileName: media.filename,
        ptt: message.mediaKind === "audio" ? media.voice : undefined,
        isAnimated:
          message.mediaKind === "sticker" ? media.animated : undefined,
        officialMediaId: media.id,
        contextInfo
      }
    };
  } else if (message.location) {
    content = {
      locationMessage: {
        degreesLatitude: message.location.latitude,
        degreesLongitude: message.location.longitude,
        name: message.location.name,
        address: message.location.address
      }
    };
  } else if (message.contacts?.length === 1) {
    const [card] = message.contacts;
    content = {
      contactMessage: { displayName: card.name, vcard: vcard(card) }
    };
  } else if (message.contacts?.length) {
    content = {
      contactsArrayMessage: {
        displayName: message.contacts[0].name,
        contacts: message.contacts.map(card => ({
          displayName: card.name,
          vcard: vcard(card)
        }))
      }
    };
  } else if (message.reaction) {
    content = {
      reactionMessage: {
        key: { id: message.reaction.messageId, remoteJid },
        text: message.reaction.emoji
      }
    };
  }

  if (!content) return null;
  return {
    key: { id: message.id, remoteJid, fromMe: false },
    pushName: message.name,
    messageTimestamp: message.timestamp,
    message: content,
    ...(message.reply ? { officialSelectedId: message.reply.id } : {})
  };
}

/** Option id picked on a button or list of the official channel. */
export const officialSelectedId = (message: unknown): string | null => {
  const id = asObject(message).officialSelectedId;
  return typeof id === "string" ? id : null;
};

// ---- delivery statuses ---------------------------------------------------

const ACKS: Record<string, number> = {
  sent: 2,
  delivered: 3,
  read: 4,
  played: 5
};

export interface OfficialAck {
  ack: number;
  error?: { code: string; message: string; rawPayload: Json };
}

/** The ack of the message from a Meta status; failed shows Meta's reason. */
export function officialStatusAck(status: OfficialStatus): OfficialAck | null {
  if (status.status === "failed") {
    const code = status.error?.code;
    return {
      ack: -1,
      error: {
        code: code ? `META-${code}` : "META",
        message: status.error?.message || "Message failed to send",
        rawPayload: { code: code ?? null, title: status.error?.title || "" }
      }
    };
  }
  const ack = ACKS[status.status];
  return ack ? { ack } : null;
}

/**
 * Meta's statuses can arrive out of order: the ticks never go back, and a
 * message that failed stays failed even if an older "sent" comes later.
 */
export const officialAckApplies = (current: number, next: number): boolean =>
  current !== -1 && (next === -1 || next > current);

// ---- 24-hour window ------------------------------------------------------

export const officialWindowOpen = (
  lastInbound: Date | null | undefined,
  now: Date = new Date()
): boolean =>
  !!lastInbound && now.getTime() - lastInbound.getTime() < OFFICIAL_WINDOW_MS;

export const officialWindowClosesAt = (
  lastInbound: Date | null | undefined
): Date | null =>
  lastInbound ? new Date(lastInbound.getTime() + OFFICIAL_WINDOW_MS) : null;

// ---- outbound ------------------------------------------------------------

/** Phone number of a WhatsApp address; groups and LIDs are not reachable. */
export function officialRecipient(jid: unknown): string {
  const value = typeof jid === "string" ? jid : "";
  const digits = value.endsWith(JID_SUFFIX)
    ? value.slice(0, -JID_SUFFIX.length)
    : value;
  if (!/^\d{5,32}$/.test(digits)) {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_INVALID_NUMBER", 400);
  }
  return digits;
}

export type OfficialOutbound =
  | { type: "text"; text: string }
  | {
      type: "media";
      kind: OfficialMediaKind;
      source: unknown;
      mimetype?: string;
      caption?: string;
      filename?: string;
      voice?: boolean;
    }
  | { type: "reaction"; messageId: string; emoji: string }
  | { type: "interactive"; interactive: Json; text: string };

/**
 * What the SuperChat asked to send (the Baileys content), for the official
 * API. Content the official API cannot send (delete, edit, polls, forward of
 * a Baileys message) is refused.
 */
export function officialOutbound(content: unknown): OfficialOutbound {
  const data = asObject(content);
  if (data.officialInteractive && typeof data.text === "string") {
    return {
      type: "interactive",
      interactive: asObject(data.officialInteractive),
      text: data.text
    };
  }
  if (typeof data.text === "string" && !data.edit && !data.delete) {
    if (!data.text.trim()) {
      throw new AppError("ERR_WHATSAPP_OFFICIAL_EMPTY_MESSAGE", 400);
    }
    return { type: "text", text: data.text };
  }
  if (data.react) {
    const react = asObject(data.react);
    const messageId = asText(asObject(react.key).id, 256);
    if (messageId) {
      return {
        type: "reaction",
        messageId,
        emoji: asText(react.text, 64) || ""
      };
    }
  }
  const kind = (["image", "video", "audio", "document", "sticker"] as const)
    .filter(item => data[item])
    .shift();
  if (kind) {
    return {
      type: "media",
      kind,
      source: data[kind],
      mimetype: asText(data.mimetype, 256),
      caption: asText(data.caption, OFFICIAL_LIMITS.captionMax),
      filename: asText(data.fileName, 255),
      voice: data.ptt === true
    };
  }
  throw new AppError("ERR_WHATSAPP_OFFICIAL_UNSUPPORTED", 400);
}

const MEDIA_MIME_FALLBACK: Record<OfficialMediaKind, string> = {
  image: "image/jpeg",
  audio: "audio/ogg",
  video: "video/mp4",
  document: "application/octet-stream",
  sticker: "image/webp"
};

export const officialMimeType = (
  kind: OfficialMediaKind,
  mimetype?: string
): string =>
  (mimetype || MEDIA_MIME_FALLBACK[kind]).split(";")[0].trim().toLowerCase();

const SUPPORTED_MIME: Record<OfficialMediaKind, string[]> = {
  image: ["image/jpeg", "image/png"],
  audio: ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"],
  video: ["video/mp4", "video/3gpp"],
  document: [],
  sticker: ["image/webp"]
};

/**
 * Meta accepts few formats per media type; anything else goes as a document,
 * so the file still reaches the client.
 */
export const officialMediaKind = (
  kind: OfficialMediaKind,
  mimetype?: string
): OfficialMediaKind =>
  kind === "document" ||
  SUPPORTED_MIME[kind].includes(officialMimeType(kind, mimetype))
    ? kind
    : "document";

/** Body of POST /{phone-number-id}/messages. */
export function officialMessagePayload(
  to: string,
  outbound: OfficialOutbound,
  { mediaId, contextId }: { mediaId?: string; contextId?: string } = {}
): Json {
  const base: Json = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to
  };
  if (contextId && outbound.type !== "reaction") {
    base.context = { message_id: contextId };
  }
  if (outbound.type === "text") {
    return {
      ...base,
      type: "text",
      text: {
        body: outbound.text,
        preview_url: /https?:\/\//i.test(outbound.text)
      }
    };
  }
  if (outbound.type === "reaction") {
    return {
      ...base,
      type: "reaction",
      reaction: { message_id: outbound.messageId, emoji: outbound.emoji }
    };
  }
  if (outbound.type === "interactive") {
    return { ...base, type: "interactive", interactive: outbound.interactive };
  }
  const media: Json = { id: mediaId };
  if (
    outbound.caption &&
    outbound.kind !== "audio" &&
    outbound.kind !== "sticker"
  ) {
    media.caption = outbound.caption;
  }
  if (outbound.kind === "document" && outbound.filename) {
    media.filename = outbound.filename;
  }
  return { ...base, type: outbound.kind, [outbound.kind]: media };
}

/**
 * The record of what went out, in the shape the listener stores (the same
 * Baileys shape: text in extendedTextMessage, media in its own message).
 */
export function officialSentMessage(
  wamid: string,
  jid: string,
  outbound: OfficialOutbound,
  contextId?: string
): Json {
  const contextInfo = contextId ? { stanzaId: contextId } : undefined;
  let message: Json;
  if (outbound.type === "text" || outbound.type === "interactive") {
    message = { extendedTextMessage: { text: outbound.text, contextInfo } };
  } else if (outbound.type === "reaction") {
    message = {
      reactionMessage: {
        key: { id: outbound.messageId, remoteJid: jid },
        text: outbound.emoji
      }
    };
  } else {
    message = {
      [MEDIA_MESSAGE[outbound.kind]]: {
        mimetype: officialMimeType(outbound.kind, outbound.mimetype),
        caption: outbound.caption,
        fileName: outbound.filename,
        ptt: outbound.kind === "audio" ? outbound.voice : undefined,
        contextInfo
      }
    };
  }
  return {
    key: { id: wamid, remoteJid: jid, fromMe: true },
    message,
    messageTimestamp: Math.floor(Date.now() / 1000),
    status: 1
  };
}

// ---- options of the external robot ---------------------------------------

/**
 * Buttons (up to 3 short titles) or a list (up to 10) for the robot's
 * options; null keeps the numbered text (texts too long for the API).
 */
export function officialInteractive(
  text: string,
  options: ExternalBotOption[],
  listLabel: string
): Json | null {
  if (!options.length || text.length > OFFICIAL_LIMITS.interactiveBodyMax) {
    return null;
  }
  const body = { text };
  if (
    options.length <= OFFICIAL_LIMITS.buttons &&
    options.every(
      option =>
        option.titulo.length <= OFFICIAL_LIMITS.buttonTitleMax &&
        !option.descricao
    )
  ) {
    return {
      type: "button",
      body,
      action: {
        buttons: options.map(option => ({
          type: "reply",
          reply: { id: option.id, title: option.titulo }
        }))
      }
    };
  }
  const label = listLabel.slice(0, OFFICIAL_LIMITS.listLabelMax);
  if (
    label &&
    options.length <= OFFICIAL_LIMITS.listRows &&
    options.every(
      option =>
        option.titulo.length <= OFFICIAL_LIMITS.rowTitleMax &&
        (option.descricao || "").length <= OFFICIAL_LIMITS.rowDescriptionMax
    )
  ) {
    return {
      type: "list",
      body,
      action: {
        button: label,
        sections: [
          {
            rows: options.map(option => ({
              id: option.id,
              title: option.titulo,
              ...(option.descricao ? { description: option.descricao } : {})
            }))
          }
        ]
      }
    };
  }
  return null;
}

// ---- registration --------------------------------------------------------

export interface OfficialCredentials {
  phoneNumberId: string;
  wabaId: string;
  token?: string;
}

/** Body of PUT /whatsapp/:id/official; the token may stay as it is. */
export function parseOfficialCredentials(
  body: unknown,
  tokenRequired: boolean
): OfficialCredentials {
  const data = asObject(body);
  const phoneNumberId = asDigits(
    typeof data.phoneNumberId === "string" ? data.phoneNumberId.trim() : ""
  );
  const wabaId = asDigits(
    typeof data.wabaId === "string" ? data.wabaId.trim() : ""
  );
  if (!phoneNumberId || !wabaId) {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_INVALID_ID", 400);
  }
  const token =
    typeof data.token === "string" && data.token.trim()
      ? data.token.trim()
      : undefined;
  if (token && !/^[A-Za-z0-9_\-.|]{20,4096}$/.test(token)) {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_INVALID_TOKEN", 400);
  }
  if (!token && tokenRequired) {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_INVALID_TOKEN", 400);
  }
  return token ? { phoneNumberId, wabaId, token } : { phoneNumberId, wabaId };
}

export interface OfficialGraphFailure {
  status: number;
  code: number | null;
  message: string;
}

/** Error of a Graph API answer, without the token or the request. */
export function officialGraphFailure(
  status: number,
  body: unknown
): OfficialGraphFailure {
  const error = asObject(asObject(body).error);
  return {
    status,
    code: asNumber(error.code) ?? null,
    message:
      asText(asObject(error.error_data).details, 1024) ||
      asText(error.message, 1024) ||
      `HTTP ${status}`
  };
}

/** Errors of the official channel reach the screen as they are. */
export const isOfficialChannelError = (err: unknown): boolean =>
  err instanceof AppError && /^ERR_WHATSAPP_OFFICIAL_/.test(err.message);

/** Last digits only: logs never carry the client's full number. */
export const maskOfficialNumber = (
  digits: string | null | undefined
): string => (digits ? `***${String(digits).slice(-4)}` : "");
