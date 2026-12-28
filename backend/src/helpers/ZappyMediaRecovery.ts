// Zap Komunick: second stage of the ZapContábil history (docs/PRD.md, RF-029).
// The first stage imported attachments as text ("📎 name"). These pure rules
// read that text back and say how the message looks once its file is stored.
import { createHash } from "crypto";
import path from "path";
import mime from "mime-types";

const IMPORTED_ATTACHMENT = /^📎 ([^\n]+)(?:\n([\s\S]+))?$/u;
const EXTENSION = /\.[A-Za-z0-9]{1,16}$/;

export interface ImportedAttachment {
  /** Name of the file in the previous system's storage. */
  fileName: string;
  caption: string;
}

export interface RecoveredMessage {
  body: string;
  mediaType: string;
  mimetype: string;
  /** Name the file gets in SuperChat, without the storage suffix. */
  fileName: string;
}

/**
 * Attachment of an imported message, or null when the text only has the type
 * ("📎 image"): without the name there is no way to ask for the file.
 */
export function parseImportedAttachment(
  body: string | null | undefined
): ImportedAttachment | null {
  const match = IMPORTED_ATTACHMENT.exec(body || "");
  if (!match) return null;
  const fileName = match[1].trim();
  if (!EXTENSION.test(fileName)) return null;
  return { fileName, caption: (match[2] || "").trim() };
}

/**
 * Name of the downloaded file on disk. The hash keeps client names out of the
 * folder and avoids characters some filesystems refuse. The downloader in
 * deploy/zapcontabil computes the same value.
 */
export function recoveryFileKey(fileName: string): string {
  const hash = createHash("sha256").update(fileName, "utf8").digest("hex");
  return `${hash}${path.extname(fileName).toLowerCase()}`;
}

/**
 * Removes what the previous storage adds before the extension:
 * "_<13-digit time>_<random>" or "_<8 characters>". Eight digits or eight
 * letters are kept, because they may be a date or a word of the real name.
 */
export function withoutStorageSuffix(fileName: string): string {
  const extension = path.extname(fileName);
  const base = fileName.slice(0, -extension.length);
  const clean = base
    .replace(/_\d{13}_[A-Za-z0-9]{2,10}$/, "")
    .replace(/_(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{8}$/, "");
  return `${clean || base}${extension}`;
}

export function recoveredMessage({
  fileName,
  caption
}: ImportedAttachment): RecoveredMessage {
  const mimetype = mime.lookup(fileName) || "application/octet-stream";
  const mediaType = mimetype.split("/")[0];
  const extension = path.extname(fileName).toLowerCase();
  // the previous system often repeats the original file name as the text
  const captionIsName =
    !caption.includes("\n") && caption.toLowerCase().endsWith(extension);
  const name =
    caption && captionIsName ? caption : withoutStorageSuffix(fileName);
  const text = captionIsName ? "" : caption;
  return {
    mimetype,
    mediaType,
    fileName: name,
    // a document needs its name on the card; image, audio and video do not
    body: ["image", "audio", "video"].includes(mediaType)
      ? text
      : [name, text].filter(Boolean).join("\n")
  };
}

/** Refuses an empty download or an error page saved in place of the file. */
export function isUsableDownload(bytes: Uint8Array, fileName: string): boolean {
  if (!bytes.length) return false;
  if (/\.(html?|json|txt|xml|svg)$/i.test(fileName)) return true;
  const start = Buffer.from(bytes.subarray(0, 64))
    .toString("latin1")
    .trimStart()
    .toLowerCase();
  return !/^(<!doctype html|<html|\{"error"|\{"message")/.test(start);
}
