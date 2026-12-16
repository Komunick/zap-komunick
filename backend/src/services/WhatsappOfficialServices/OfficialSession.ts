import { promises as fs } from "fs";
import { Readable } from "stream";
import AppError from "../../errors/AppError";
import { decryptCredential } from "../../helpers/CredentialCipher";
import {
  OFFICIAL_WINDOW_CLOSED,
  OFFICIAL_WINDOW_ERROR_CODE,
  officialMediaKind,
  officialMessagePayload,
  officialMimeType,
  officialOutbound,
  officialRecipient,
  officialSentMessage
} from "../../helpers/WhatsappOfficialRules";
import { Session } from "../../libs/wbot";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import {
  OfficialGraphError,
  downloadOfficialMedia,
  fetchOfficialMediaInfo,
  markOfficialRead,
  sendOfficialMessage,
  uploadOfficialMedia
} from "./GraphClient";
import { assertOfficialWindow } from "./OfficialWindow";

// Zap Komunick: a WhatsApp channel through the official Meta API seen by the
// rest of the SuperChat as a session (docs/PRD.md, RF-036). The sector menu,
// the general triage, the robot, the hours and the attendants send through
// sendMessage, as on Baileys; this session turns that into Graph API calls.
// What the official API cannot do (groups, edit, delete) is refused.

type Json = Record<string, unknown>;

export const officialTokenName = (
  whatsappId: number
): `whatsappOfficial:${number}` => `whatsappOfficial:${whatsappId}`;

const MAX_OUTBOUND_BYTES = 100 * 1024 * 1024;

const readStream = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let size = 0;
  // eslint-disable-next-line no-restricted-syntax
  for await (const chunk of stream) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += piece.length;
    if (size > MAX_OUTBOUND_BYTES) throw new Error("ERR_FILESIZE_OVER_LIMIT");
    chunks.push(piece);
  }
  return Buffer.concat(chunks.map(piece => Uint8Array.from(piece)));
};

/** The file of a Baileys media content: buffer, stream, path or address. */
const readSource = async (source: unknown): Promise<Buffer> => {
  if (Buffer.isBuffer(source)) return source;
  const data = (source || {}) as { stream?: Readable; url?: unknown };
  if (data.stream) return readStream(data.stream);
  const location = typeof source === "string" ? source : data.url;
  if (typeof location === "string" && /^https?:\/\//i.test(location)) {
    const response = await fetch(location, {
      signal: AbortSignal.timeout(60000)
    });
    if (!response.ok) throw new Error(`media HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
  if (typeof location === "string" && location) return fs.readFile(location);
  throw new AppError("ERR_WHATSAPP_OFFICIAL_UNSUPPORTED", 400);
};

/** Meta's refusal of free text after 24 hours becomes the window error. */
const asSendError = (err: unknown): unknown =>
  err instanceof OfficialGraphError &&
  err.failure.code === OFFICIAL_WINDOW_ERROR_CODE
    ? new AppError(OFFICIAL_WINDOW_CLOSED, 400)
    : err;

const extensionOf = (mimetype: string): string =>
  (mimetype.split("/")[1] || "bin").split(";")[0].replace(/[^\w]/g, "") ||
  "bin";

export interface OfficialDownloadable {
  officialMediaId?: string;
  officialMediaUrl?: string;
  mimetype?: string;
  fileName?: string;
}

export const createOfficialSession = (
  whatsapp: Whatsapp,
  account: WhatsappOfficialAccount
): Session => {
  const token = decryptCredential(
    whatsapp.companyId,
    officialTokenName(whatsapp.id),
    account.tokenEncrypted
  );
  const { phoneNumberId } = account;
  const digits =
    (account.displayPhoneNumber || "").replace(/\D/g, "") || phoneNumberId;
  const myJid = `${digits}@s.whatsapp.net`;
  const noop = (): void => undefined;
  const unsupported = async (): Promise<never> => {
    throw new AppError("ERR_WHATSAPP_OFFICIAL_UNSUPPORTED", 400);
  };

  const sendMessage = async (
    jid: string,
    content: unknown,
    options: Json = {}
  ): Promise<Json> => {
    const to = officialRecipient(jid);
    const outbound = officialOutbound(content);
    await assertOfficialWindow(whatsapp.companyId, whatsapp.id, to);
    const quotedId = ((options.quoted as Json)?.key as Json)?.id;
    const contextId =
      typeof quotedId === "string" && quotedId.startsWith("wamid.")
        ? quotedId
        : undefined;
    let mediaId: string | undefined;
    if (outbound.type === "media") {
      outbound.kind = officialMediaKind(outbound.kind, outbound.mimetype);
      const mimetype = officialMimeType(outbound.kind, outbound.mimetype);
      const data = await readSource(outbound.source);
      const filename =
        outbound.filename || `${outbound.kind}.${extensionOf(mimetype)}`;
      outbound.filename = filename;
      mediaId = await uploadOfficialMedia(
        phoneNumberId,
        token,
        data,
        mimetype,
        filename
      );
    }
    try {
      const wamid = await sendOfficialMessage(
        phoneNumberId,
        token,
        officialMessagePayload(to, outbound, { mediaId, contextId })
      );
      const sent = officialSentMessage(
        wamid,
        `${to}@s.whatsapp.net`,
        outbound,
        contextId
      );
      // a sent file that goes to the history (e.g. a scheduled message)
      // is read back from Meta by this id
      if (mediaId) {
        Object.values(sent.message as Record<string, Json>)[0].officialMediaId =
          mediaId;
      }
      return sent;
    } catch (err) {
      throw asSendError(err);
    }
  };

  /** Reading the newest message marks the earlier ones too. */
  const readMessages = async (keys: Json[]): Promise<void> => {
    const newest = (keys || []).find(
      key => key && !key.fromMe && typeof key.id === "string"
    );
    if (newest) await markOfficialRead(phoneNumberId, token, String(newest.id));
  };

  const downloadOfficialMediaOf = async (
    media: OfficialDownloadable,
    maxBytes: number
  ): Promise<{ data: Buffer; mimetype: string; filename: string }> => {
    if (!media?.officialMediaId) throw new Error("ERR_WAPP_DOWNLOAD_MEDIA");
    const info = media.officialMediaUrl
      ? null
      : await fetchOfficialMediaInfo(media.officialMediaId, token);
    if (info?.fileSize && info.fileSize > maxBytes) {
      throw new Error("ERR_FILESIZE_OVER_LIMIT");
    }
    const data = await downloadOfficialMedia(
      media.officialMediaUrl || info.url,
      token,
      maxBytes
    );
    const mimetype = media.mimetype || info?.mimeType || "";
    return {
      data,
      mimetype,
      filename:
        media.fileName ||
        `${media.officialMediaId.slice(-12)}-${Date.now()}.${extensionOf(
          mimetype
        )}`
    };
  };

  const session = {
    id: whatsapp.id,
    official: true,
    myJid,
    user: { id: myJid, name: account.verifiedName || whatsapp.name },
    ev: { on: noop, off: noop, removeAllListeners: noop },
    ws: { close: async () => undefined, removeAllListeners: noop },
    end: noop,
    logout: async () => undefined,
    cacheMessage: noop,
    sendPresenceUpdate: async () => undefined,
    presenceSubscribe: async () => undefined,
    sendReceipts: async () => undefined,
    chatModify: async () => undefined,
    profilePictureUrl: async () => undefined,
    onWhatsApp: async (...jids: string[]) =>
      jids.map(jid => ({
        exists: true,
        jid: jid.includes("@")
          ? jid
          : `${jid.replace(/\D/g, "")}@s.whatsapp.net`
      })),
    groupMetadata: unsupported,
    // privacy is set in the WhatsApp Manager of Meta, not here
    fetchPrivacySettings: unsupported,
    updateReadReceiptsPrivacy: unsupported,
    updateProfilePicturePrivacy: unsupported,
    updateStatusPrivacy: unsupported,
    updateOnlinePrivacy: unsupported,
    updateLastSeenPrivacy: unsupported,
    updateGroupsAddPrivacy: unsupported,
    updateCallPrivacy: unsupported,
    updateDefaultDisappearingMode: unsupported,
    readMessages,
    sendMessage,
    downloadOfficialMedia: downloadOfficialMediaOf,
    fetchOfficialMediaInfo: (mediaId: string) =>
      fetchOfficialMediaInfo(mediaId, token)
  };
  return session as unknown as Session;
};
