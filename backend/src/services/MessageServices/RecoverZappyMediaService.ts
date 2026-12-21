// Zap Komunick: gives the attachments imported as text from ZapContábil their
// files back (docs/PRD.md, RF-029, second stage).
import path from "path";
import { promises as fs } from "fs";
import { Op, WhereOptions } from "sequelize";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import { getPublicPath } from "../../helpers/GetPublicPath";
import saveMediaToFile from "../../helpers/saveMediaFile";
import {
  ImportedAttachment,
  isUsableDownload,
  parseImportedAttachment,
  recoveredMessage,
  recoveryFileKey
} from "../../helpers/ZappyMediaRecovery";

const BATCH = 1000;
// a full disk or a folder without permission fails for every file
const MAX_FAILURES_IN_A_ROW = 20;

interface PendingMessage {
  message: Message;
  attachment: ImportedAttachment | null;
}

export interface RecoveryListing {
  files: Array<{ name: string; key: string }>;
  messages: number;
  withoutName: number;
}

export interface RecoveryResult {
  messages: number;
  withoutName: number;
  notDownloaded: number;
  invalidFile: number;
  ready: number;
  bytes: number;
  attached: number;
  changedMeanwhile: number;
  failed: number;
  errors: Record<string, number>;
  /** Too many failures in a row: the rest was not tried. */
  stopped: boolean;
}

/**
 * Visits the imported attachments still without a file, in id order, until
 * `visit` answers false.
 */
async function eachPendingMessage(
  companyId: number,
  visit: (pending: PendingMessage) => Promise<boolean | void>
): Promise<void> {
  let after: { id: string; ticketId: number } | null = null;
  let more = true;
  while (more) {
    const conditions: WhereOptions[] = [
      {
        companyId,
        isDeleted: false,
        mediaUrl: null,
        // only imported messages have neither (helpers/ImportedMessage)
        dataJson: null,
        remoteJid: null,
        body: { [Op.like]: "📎 %" }
      }
    ];
    if (after) {
      conditions.push({
        [Op.or]: [
          { id: { [Op.gt]: after.id } },
          { id: after.id, ticketId: { [Op.gt]: after.ticketId } }
        ]
      });
    }
    const rows = await Message.findAll({
      where: { [Op.and]: conditions },
      attributes: ["id", "ticketId", "companyId", "body"],
      include: [
        {
          model: Ticket,
          as: "ticket",
          attributes: ["id", "companyId", "contactId"],
          where: { companyId },
          required: true
        }
      ],
      order: [
        ["id", "ASC"],
        ["ticketId", "ASC"]
      ],
      limit: BATCH
    });
    for (let i = 0; i < rows.length; i += 1) {
      const message = rows[i];
      const proceed = await visit({
        message,
        attachment: parseImportedAttachment(message.body)
      });
      if (proceed === false) return;
      after = { id: message.id, ticketId: message.ticketId };
    }
    more = rows.length === BATCH;
  }
}

/** Names to download. Reads only. */
export async function listZappyMedia(
  companyId: number
): Promise<RecoveryListing> {
  const files = new Map<string, string>();
  const listing = { messages: 0, withoutName: 0 };
  await eachPendingMessage(companyId, async ({ attachment }) => {
    listing.messages += 1;
    if (!attachment) listing.withoutName += 1;
    else files.set(recoveryFileKey(attachment.fileName), attachment.fileName);
  });
  return {
    files: Array.from(files, ([key, name]) => ({ name, key })),
    ...listing
  };
}

/** Size and first bytes of a download, or null when it is not there. */
async function inspectDownload(
  file: string
): Promise<{ size: number; start: Uint8Array } | null> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(file, "r");
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
  try {
    const { size } = await handle.stat();
    const start = new Uint8Array(64);
    const { bytesRead } = await handle.read(start, 0, start.length, 0);
    return { size, start: start.slice(0, bytesRead) };
  } finally {
    await handle.close();
  }
}

const removeStored = async (mediaUrl: string): Promise<void> => {
  // each stored file has a folder of its own (saveMediaToFile)
  await fs.rm(path.dirname(path.join(getPublicPath(), mediaUrl)), {
    recursive: true,
    force: true
  });
};

/** Stores the file and links it, only if the message is still as it was read. */
async function attach(
  message: Message,
  attachment: ImportedAttachment,
  data: Buffer
): Promise<boolean> {
  const recovered = recoveredMessage(attachment);
  const mediaUrl = await saveMediaToFile(
    { data, mimetype: recovered.mimetype, filename: recovered.fileName },
    { destination: message.ticket }
  );
  try {
    const [updated] = await Message.update(
      { mediaUrl, mediaType: recovered.mediaType, body: recovered.body },
      {
        where: {
          id: message.id,
          ticketId: message.ticketId,
          companyId: message.companyId,
          mediaUrl: null,
          isDeleted: false,
          body: message.body
        },
        // keeps updatedAt: the message itself did not change
        silent: true
      }
    );
    if (!updated) await removeStored(mediaUrl);
    return updated > 0;
  } catch (err) {
    await removeStored(mediaUrl);
    throw err;
  }
}

/**
 * Matches the downloaded files with the messages. Without `execute` it only
 * counts. Safe to repeat: a message that already has its file is not read.
 */
export async function recoverZappyMedia({
  companyId,
  directory,
  execute,
  onProgress
}: {
  companyId: number;
  directory: string;
  execute: boolean;
  onProgress?: (result: RecoveryResult) => void;
}): Promise<RecoveryResult> {
  const result: RecoveryResult = {
    messages: 0,
    withoutName: 0,
    notDownloaded: 0,
    invalidFile: 0,
    ready: 0,
    bytes: 0,
    attached: 0,
    changedMeanwhile: 0,
    failed: 0,
    errors: {},
    stopped: false
  };
  let failuresInARow = 0;
  await eachPendingMessage(companyId, async ({ message, attachment }) => {
    result.messages += 1;
    if (result.messages % BATCH === 0) onProgress?.(result);
    if (!attachment) {
      result.withoutName += 1;
      return true;
    }
    const file = path.join(directory, recoveryFileKey(attachment.fileName));
    const downloaded = await inspectDownload(file);
    if (!downloaded) {
      result.notDownloaded += 1;
      return true;
    }
    if (!isUsableDownload(downloaded.start, attachment.fileName)) {
      result.invalidFile += 1;
      return true;
    }
    result.ready += 1;
    result.bytes += downloaded.size;
    if (!execute) return true;
    try {
      const data = await fs.readFile(file);
      if (await attach(message, attachment, data)) result.attached += 1;
      else result.changedMeanwhile += 1;
      failuresInARow = 0;
    } catch (err) {
      // class and code only: the error text may carry names of the client
      const reason = [err?.name || "Error", err?.original?.code || err?.code]
        .filter(Boolean)
        .join(" ");
      result.failed += 1;
      result.errors[reason] = (result.errors[reason] || 0) + 1;
      failuresInARow += 1;
      result.stopped = failuresInARow >= MAX_FAILURES_IN_A_ROW;
    }
    return !result.stopped;
  });
  return result;
}
