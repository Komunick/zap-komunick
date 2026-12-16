import path from "path";
import fs from "fs";
import * as Sentry from "@sentry/node";
import { isNil, head, keys } from "lodash";

import {
  WASocket,
  downloadContentFromMessage,
  extractMessageContent,
  getContentType,
  jidNormalizedUser,
  MessageUpsertType,
  proto,
  WAMessage,
  WAMessageUpdate,
  WAMessageStubType,
  WAGenericMediaMessage,
  WALocationMessage,
  WAMessageStatus,
  WAMessageKey
} from "libzapitu-rf";
import { Mutex } from "async-mutex";
import { Op } from "sequelize";
import { Transform } from "stream";
import { Throttle } from "stream-throttle";
import { Sequelize } from "sequelize-typescript";
import Contact from "../../models/Contact";
import Ticket from "../../models/Ticket";
import Message, { MessageErrorPayload } from "../../models/Message";
import OldMessage from "../../models/OldMessage";

import { getIO } from "../../libs/socket";
import CreateMessageService, {
  websocketCreateMessage
} from "../MessageServices/CreateMessageService";
import { logger } from "../../utils/logger";
import FindOrCreateTicketService from "../TicketServices/FindOrCreateTicketService";
import ShowWhatsAppService from "../WhatsappService/ShowWhatsAppService";
import UpdateTicketService, {
  UpdateTicketData,
  websocketUpdateTicket
} from "../TicketServices/UpdateTicketService";
import formatBody from "../../helpers/Mustache";
import TicketTraking from "../../models/TicketTraking";
import UserRating from "../../models/UserRating";
import SendWhatsAppMessage from "./SendWhatsAppMessage";
import Queue from "../../models/Queue";
import QueueOption from "../../models/QueueOption";
import VerifyCurrentSchedule, {
  ScheduleResult
} from "../CompanyService/VerifyCurrentSchedule";
import Campaign from "../../models/Campaign";
import {
  publishCampaignProgress,
  recordCampaignReceipt
} from "../CampaignService/CampaignDelivery";
import CampaignShipping from "../../models/CampaignShipping";
import { campaignQueue } from "../../queues/campaign";
import User from "../../models/User";
import Setting from "../../models/Setting";
import { debounce } from "../../helpers/Debounce";
import { collectStream } from "../../helpers/CollectStream";
import { getMessageFileOptions, MediaInfo } from "./SendWhatsAppMedia";
import { makeRandomId } from "../../helpers/MakeRandomId";
import CheckSettings, { GetCompanySetting } from "../../helpers/CheckSettings";
import Whatsapp from "../../models/Whatsapp";
import { SimpleObjectCache } from "../../helpers/simpleObjectCache";
import { getPublicPath } from "../../helpers/GetPublicPath";
import { getWhatsAppMediaDownloadOptions } from "../../helpers/WhatsAppProxyAgent";
import { Session } from "../../libs/wbot";
import { checkCompanyCompliant } from "../../helpers/CheckCompanyCompliant";
import { transcriber } from "../../helpers/transcriber";
import { resolveCredential } from "../CredentialServices/CredentialService";
import { parseToMilliseconds } from "../../helpers/parseToMilliseconds";
import { randomValue } from "../../helpers/randomValue";
import { getJidOf } from "./getJidOf";
import { verifyContact } from "./verifyContact";
import { decryptMessageEdit } from "./decryptMessageEdit";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import IsWhatsAppQueueLinked from "../../helpers/IsWhatsAppQueueLinked";
import { readGeneralTriageQueueId } from "../../helpers/GeneralTriage";
import {
  assignGeneralTriageDestination,
  claimGeneralTriageMenu,
  startGeneralTriageWait
} from "./GeneralTriageRouting";
import {
  formatQueueMenu,
  pickMenuQueue
} from "../../helpers/WhatsappQueueMenu";
import { authorizeQueueOption } from "../QueueOptionService/AuthorizeQueueOptionService";
import saveMediaToFile from "../../helpers/saveMediaFile";
import { _t } from "../TranslationServices/i18nService";
import WhatsappLidMap from "../../models/WhatsappLidMap";
import normalizePhone from "../../helpers/NormalizePhone";
import {
  emitTicketContext,
  invalidateTicketNotifications,
  revokeTicketContextRooms
} from "../SocketServices/TicketContextSocketService";

export interface ImessageUpsert {
  messages: proto.IWebMessageInfo[];
  type: MessageUpsertType;
}

export interface MentionPayload {
  contactId?: number;
  name?: string;
  number?: string;
}

interface IMe {
  name: string;
  id: string;
}

const wbotMutex = new Mutex();
const ackMutex = new Mutex();

const groupContactCache = new SimpleObjectCache<Contact>(1000 * 30, logger);
const outOfHoursCache = new SimpleObjectCache<boolean>(1000 * 60 * 5, logger);

const getTypeMessage = (msg: proto.IWebMessageInfo): string => {
  return getContentType(msg.message);
};

const msgLocationBody = (locationMessage: WALocationMessage) => {
  if (!locationMessage) return "";

  let body = "📍\n";

  if (locationMessage.name) {
    body += `*${locationMessage.name}*\n`;
  }

  if (locationMessage.address) {
    body += `_${locationMessage.address}_\n`;
  }

  if (locationMessage.degreesLatitude && locationMessage.degreesLongitude) {
    body += `https://maps.google.com/maps?q=${locationMessage.degreesLatitude}%2C${locationMessage.degreesLongitude}&z=17&hl=pt-BR\n`;
  }

  return body;
};

export const getBodyFromTemplateMessage = (
  templateMessage: proto.Message.ITemplateMessage
) => {
  const title =
    templateMessage.interactiveMessageTemplate?.header?.title?.trim() ||
    templateMessage.hydratedTemplate?.hydratedTitleText?.trim();

  const body =
    templateMessage.interactiveMessageTemplate?.body?.text?.trim() ||
    templateMessage.hydratedTemplate?.hydratedContentText?.trim() ||
    "";

  const footer =
    templateMessage.interactiveMessageTemplate?.footer?.text?.trim() ||
    templateMessage.hydratedTemplate?.hydratedFooterText?.trim();

  return (
    (title ? `*${title}*\n\n` : "") +
    (body || "") +
    (footer ? `\n\n⣿${footer}⣿` : "")
  );
};

const processMention = async (body: string, mention: string) => {
  const payload: MentionPayload = {};

  let contact: Contact;
  if (mention.endsWith("@lid")) {
    const lidMap = await WhatsappLidMap.findOne({
      where: { lid: mention },
      include: [Contact]
    });
    contact = lidMap?.contact;
  }

  if (!contact) {
    contact = await Contact.findOne({
      where: {
        number: {
          [Op.or]: [mention, mention.split("@")[0]]
        }
      }
    });
  }

  if (contact) {
    payload.contactId = contact.id;
    payload.name = contact.name;
    payload.number = contact.number;
  } else {
    payload.number = mention.split("@")[0];
  }

  const b64payload = Buffer.from(JSON.stringify(payload)).toString("base64");
  body = body.replace(`@${mention.split("@")[0]}`, `@[${b64payload}]`);
  return body;
};

export const getBodyMessage = async (msg: proto.IMessage): Promise<string> => {
  try {
    if (!msg) {
      return "";
    }

    const type = getContentType(msg);

    const types = {
      conversation: msg?.conversation,
      editedMessage:
        msg?.editedMessage?.message?.protocolMessage?.editedMessage
          ?.conversation,
      imageMessage: msg?.imageMessage?.caption,
      videoMessage: msg?.videoMessage?.caption,
      extendedTextMessage: msg?.extendedTextMessage?.text,
      buttonsMessage: msg?.buttonsMessage?.contentText,
      listMessage: msg?.listMessage?.description,
      templateMessage:
        msg?.templateMessage && getBodyFromTemplateMessage(msg.templateMessage),
      buttonsResponseMessage: msg?.buttonsResponseMessage?.selectedButtonId,
      templateButtonReplyMessage: msg?.templateButtonReplyMessage?.selectedId,
      messageContextInfo:
        msg?.buttonsResponseMessage?.selectedButtonId ||
        msg?.listResponseMessage?.title,
      viewOnceMessageV2:
        msg?.viewOnceMessageV2?.message?.imageMessage?.caption || "",
      stickerMessage: "sticker",
      contactMessage:
        msg?.contactMessage?.vcard &&
        JSON.stringify({
          ticketzvCard: [
            {
              displayName: msg.contactMessage.displayName,
              vcard: msg.contactMessage.vcard
            }
          ]
        }),
      contactsArrayMessage:
        msg?.contactsArrayMessage &&
        JSON.stringify({
          ticketzvCard: msg.contactsArrayMessage.contacts
        }),
      locationMessage: msgLocationBody(msg?.locationMessage),
      liveLocationMessage: `Latitude: ${msg?.liveLocationMessage?.degreesLatitude} - Longitude: ${msg?.liveLocationMessage?.degreesLongitude}`,
      documentMessage: msg?.documentMessage?.caption,
      documentWithCaptionMessage:
        msg?.documentWithCaptionMessage?.message?.documentMessage?.caption,
      audioMessage: "🔊",
      listResponseMessage:
        msg?.listResponseMessage?.singleSelectReply?.selectedRowId,
      reactionMessage: msg?.reactionMessage?.text || "reaction",
      interactiveMessage: msg?.interactiveMessage?.body?.text || ""
    };

    const objKey = Object.keys(types).find(key => key === type);

    if (!objKey) {
      logger.warn({ type, msg }, "received unsupported message");
      return `unsupported message: ${type}`;
    }
    let body = types[type] || "";
    if (!body && type !== "imageMessage") {
      logger.debug({ msg, type }, "Body is empty");
    }
    if (typeof body !== "string") {
      body = "unsupported body content";
    }

    // eslint-disable-next-line no-restricted-syntax
    for (const mention of (
      msg[type] as { contextInfo?: { mentionedJid?: string[] } }
    )?.contextInfo?.mentionedJid ?? []) {
      body = await processMention(body, mention);
    }

    return body;
  } catch (error) {
    logger.error({ error, msg }, `getBodyMessage: error: ${error?.message}`);
    return null;
  }
};

type QuotedMessage = {
  quotedId: string;
  quotedMsg: proto.IMessage | undefined;
  participant: string;
};

/**
 * @description: extract quoted message info from a message
 * @param {proto.IWebMessageInfo} msg - message to extract quoted info from
 * @return {QuotedMessage} - object containing quotedId and quotedMsg
 */
const getQuotedMessage = (msg: proto.IWebMessageInfo): QuotedMessage => {
  const message = extractMessageContent(msg.message)[
    Object.keys(msg?.message).values().next().value
  ];

  return {
    quotedId:
      message?.contextInfo?.stanzaId || msg?.message?.reactionMessage?.key?.id,
    quotedMsg: message?.contextInfo?.quotedMessage,
    participant: message?.contextInfo?.participant
  };
};

const getMeSocket = (wbot: Session): IMe => {
  return {
    id: jidNormalizedUser((wbot as WASocket).user.id),
    name: (wbot as WASocket).user.name
  };
};

const getSenderMessage = (
  msg: proto.IWebMessageInfo,
  wbot: Session
): string => {
  const me = getMeSocket(wbot);
  if (msg.key.fromMe) return me.id;

  const senderId =
    msg.participant || msg.key.participant || msg.key.remoteJid || undefined;

  return senderId && jidNormalizedUser(senderId);
};

const getContactMessage = async (msg: WAMessage, wbot: Session) => {
  const isGroup = msg.key.remoteJid.includes("g.us");
  const mainJid = isGroup
    ? msg.key.remoteJid
    : msg.key?.sender_pn || msg.key?.peer_recipient_pn || msg.key.remoteJid;
  const numberJid = msg.key?.sender_pn || msg.key?.peer_recipient_pn;
  const rawNumber = mainJid.replace(/\D/g, "");
  return isGroup
    ? {
        id: getSenderMessage(msg, wbot),
        name: msg.pushName
      }
    : {
        id: mainJid,
        lid:
          msg.key?.sender_lid ||
          msg.key?.peer_recipient_lid ||
          (msg.key.remoteJid.endsWith("@lid") ? msg.key.remoteJid : undefined),
        jid: numberJid,
        name: msg.key.fromMe ? rawNumber : msg.pushName || msg.verifiedBizName
      };
};

const getUnpackedMessage = (msg: proto.IWebMessageInfo) => {
  return (
    msg.message?.documentWithCaptionMessage?.message ||
    msg.message?.ephemeralMessage?.message ||
    msg.message?.viewOnceMessage?.message ||
    msg.message?.viewOnceMessageV2?.message ||
    msg.message?.ephemeralMessage?.message ||
    msg.message?.interactiveMessage?.header ||
    msg.message?.highlyStructuredMessage?.hydratedHsm?.hydratedTemplate ||
    msg.message
  );
};

const getMessageMedia = (message: proto.IMessage) => {
  return (
    message?.imageMessage ||
    message?.audioMessage ||
    message?.videoMessage ||
    message?.stickerMessage ||
    message?.documentMessage ||
    message?.documentWithCaptionMessage?.message?.documentMessage ||
    message?.templateMessage?.interactiveMessageTemplate?.header
      ?.imageMessage ||
    message?.templateMessage?.interactiveMessageTemplate?.header
      ?.videoMessage ||
    message?.templateMessage?.interactiveMessageTemplate?.header
      ?.documentMessage ||
    message?.templateMessage?.hydratedTemplate?.imageMessage ||
    message?.templateMessage?.hydratedTemplate?.videoMessage ||
    message?.templateMessage?.hydratedTemplate?.documentMessage ||
    null
  );
};

const downloadStream = async (stream: Transform): Promise<Buffer> => {
  const MAX_SPEED = (5 * 1024 * 1024) / 8; // 5Mbps
  const THROTTLE_SPEED = (1024 * 1024) / 8; // 1Mbps
  const LARGE_FILE_SIZE = 1024 * 1024; // 1 MiB

  const throttle = new Throttle({ rate: MAX_SPEED });

  try {
    return await collectStream(stream.pipe(throttle), totalSize => {
      if (totalSize > LARGE_FILE_SIZE) {
        throttle.rate = THROTTLE_SPEED;
      }
    });
  } catch (error) {
    Sentry.setExtra("ERR_WAPP_DOWNLOAD_MEDIA", { error });
    Sentry.captureException(new Error("ERR_WAPP_DOWNLOAD_MEDIA"));
    throw new Error("ERR_WAPP_DOWNLOAD_MEDIA");
  }
};

type ThumbnailMessage = {
  mediaKey?: Uint8Array | null;
  thumbnailDirectPath?: string | null;
  mimetype?: string;
};

export const normalizeThumbnailMediaType = (
  mimetype: string
): "thumbnail-video" | "thumbnail-image" | "thumbnail-document" => {
  const types = ["thumbnail-video", "thumbnail-image", "thumbnail-document"];
  const type = `thumbnail-${mimetype.split("/")[0]}`;

  if (!types.includes(type)) {
    return "thumbnail-document";
  }

  return type as "thumbnail-video" | "thumbnail-image" | "thumbnail-document";
};

const downloadThumbnail = async ({
  thumbnailDirectPath: directPath,
  mediaKey,
  mimetype
}: ThumbnailMessage) => {
  if (!directPath || !mediaKey) {
    return null;
  }

  const mediaType = mimetype
    ? normalizeThumbnailMediaType(mimetype)
    : "thumbnail-link";

  const stream = await downloadContentFromMessage(
    { mediaKey, directPath },
    mediaType,
    getWhatsAppMediaDownloadOptions()
  );

  if (!stream) {
    throw new Error("Failed to get stream");
  }

  const buffer = await downloadStream(stream);

  if (!buffer) {
    throw new Error("ERR_WAPP_DOWNLOAD_MEDIA");
  }

  const filename = `thumbnail-${makeRandomId(5)}-${new Date().getTime()}.jpg`;

  const media = {
    data: buffer,
    mimetype: "image/jpeg",
    filename
  };
  return media;
};

export const normalizeMediaType = (
  mimetype: string
): "audio" | "video" | "image" | "document" => {
  const types = ["audio", "video", "image", "document"];
  const type = mimetype.split("/")[0];

  if (!types.includes(type)) {
    return "document";
  }

  return type as "audio" | "video" | "image" | "document";
};

const downloadMedia = async (
  msg: proto.IMessage,
  wbot: Session,
  ticket: Ticket,
  fromMe: boolean
) => {
  const message = getMessageMedia(msg);

  if (!message) {
    return null;
  }

  const fileLimit = parseInt(await CheckSettings("downloadLimit", "15"), 10);
  if (
    wbot &&
    message?.fileLength &&
    +message.fileLength > fileLimit * 1024 * 1024
  ) {
    const autoMessage = _t("*Automated message*", ticket);
    const limitMessage = _t("Our system only accepts files up to ", ticket);
    const limitInstructions = _t(
      "We received a file beyond the size limit, If necessary, it can be obtained in the WhatsApp application.",
      ticket
    );
    const fileLimitMessage = {
      text: `${autoMessage}: ${limitMessage} ${fileLimit} MiB`
    };

    if (!ticket.isGroup && !fromMe) {
      const sendMsg = await wbot.sendMessage(
        getJidOf(ticket.contact),
        fileLimitMessage
      );

      sendMsg.message.extendedTextMessage.text = `${autoMessage}: ${limitInstructions}.`;

      await verifyMessage(sendMsg, ticket, ticket.contact);
    }
    throw new Error("ERR_FILESIZE_OVER_LIMIT");
  }

  const messageType = msg?.documentMessage
    ? "document"
    : normalizeMediaType(message.mimetype);

  let stream: Transform;
  let contDownload = 0;
  const downloadOptions = getWhatsAppMediaDownloadOptions();

  while (contDownload < 10 && !stream) {
    try {
      const tmpMessage = { ...message };
      if (tmpMessage?.directPath) {
        tmpMessage.url = "";
      }

      stream = await downloadContentFromMessage(
        tmpMessage,
        messageType,
        downloadOptions
      );
    } catch {
      contDownload += 1;

      await new Promise(resolve => {
        setTimeout(resolve, 1000 * contDownload * 2);
      });
      logger.warn({ msg }, `>>>> erro ${contDownload} de baixar o arquivo`);
    }
  }

  if (!stream) {
    throw new Error("Failed to get stream");
  }

  const buffer = await downloadStream(stream);

  if (!buffer) {
    Sentry.setExtra("ERR_WAPP_DOWNLOAD_MEDIA", { msg });
    Sentry.captureException(new Error("ERR_WAPP_DOWNLOAD_MEDIA"));
    throw new Error("ERR_WAPP_DOWNLOAD_MEDIA");
  }

  let filename = msg?.documentMessage?.fileName || "";

  if (!filename) {
    const ext = message.mimetype.split("/")[1].split(";")[0];
    filename = `${makeRandomId(5)}-${new Date().getTime()}.${ext}`;
  }

  const media = {
    data: buffer,
    mimetype: message.mimetype,
    filename
  };
  return media;
};

const storeQuotedMessage = async (
  quotedMessage: QuotedMessage,
  ticket: Ticket,
  wbot: Session
): Promise<Message> => {
  const { quotedId, quotedMsg, participant } = quotedMessage;

  if (!quotedMsg || !quotedId || !participant) return null;

  if (!wbot) {
    wbot = await GetTicketWbot(ticket);
  }

  const body = (await getBodyMessage(quotedMsg)) || "";
  const fromMe = !!wbot.myJid && participant === wbot.myJid;

  const messageMedia = getMessageMedia(quotedMsg);

  const thumbnailMsg =
    messageMedia && keys(messageMedia).includes("thumbnailDirectPath")
      ? messageMedia
      : null;
  const thumbnailMedia =
    thumbnailMsg && (await downloadThumbnail(thumbnailMsg));
  const media =
    messageMedia && (await downloadMedia(quotedMsg, wbot, ticket, fromMe));

  let mediaUrl = null;
  if (media) {
    mediaUrl = await saveMediaToFile(media, { destination: ticket });
  }

  let thumbnailUrl = null;
  if (thumbnailMedia) {
    thumbnailUrl = await saveMediaToFile(thumbnailMedia, {
      destination: ticket
    });
  }

  const mediaType = media?.mimetype.split("/")[0];

  const messageData = {
    id: `${quotedId}-${ticket.id}`,
    ticketId: ticket.id,
    body,
    fromMe,
    mediaType,
    mediaUrl,
    thumbnailUrl,
    read: true,
    dataJson: JSON.stringify(quotedMsg)
  };

  return CreateMessageService({
    messageData,
    companyId: ticket.companyId
  });
};

const verifyQuotedMessage = async (
  msg: proto.IWebMessageInfo,
  ticket: Ticket,
  wbot?: Session
): Promise<Message | null> => {
  if (!msg) return null;
  const quotedMessage = getQuotedMessage(msg);
  const { quotedId } = quotedMessage;

  if (!quotedId) return null;

  const originals = await Message.findAll({
    where: {
      id: quotedId,
      companyId: ticket.companyId
    },
    attributes: ["id", "ticketId"],
    include: [
      {
        model: Ticket,
        as: "ticket",
        where: { companyId: ticket.companyId },
        attributes: ["contactId", "whatsappId"],
        required: true
      }
    ],
    limit: 2
  });

  if (originals.length) {
    const [original] = originals;
    // quotedMsgId alone cannot identify one of several matching rows.
    if (
      originals.length !== 1 ||
      original.ticket.contactId !== ticket.contactId ||
      original.ticket.whatsappId !== ticket.whatsappId
    ) {
      return null;
    }
    return original;
  }

  const storedQuote = await Message.findOne({
    where: {
      id: `${quotedId}-${ticket.id}`,
      ticketId: ticket.id,
      companyId: ticket.companyId
    }
  });
  return storedQuote ?? storeQuotedMessage(quotedMessage, ticket, wbot);
};

/**
 * @description: call UpdateTicketService to update ticket status, if ticketData have a queue id it will not run the chatbot
 * @params {Ticket} ticket - ticket to be updated
 * @params {UpdateTicketData} ticketData - data to be updated
 * @returns {Promise<Ticket>} - updated ticket
 */
async function updateTicket(
  ticket: Ticket,
  ticketData: UpdateTicketData
): Promise<Ticket> {
  await UpdateTicketService({
    ticketData,
    ticketId: ticket.id,
    companyId: ticket.companyId,
    dontRunChatbot: !!ticketData.queueId
  });
  await ticket.reload();
  return ticket;
}

type VerifyMessageOptions = {
  userId?: number;
  skipWebsocket?: boolean;
};

type VerifyMediaMessageOptions = VerifyMessageOptions & {
  messageMedia?: WAGenericMediaMessage | null;
  mediaInfo?: MediaInfo | null;
  wbot?: Session | null;
};

export const verifyMediaMessage = async (
  msg: proto.IWebMessageInfo,
  ticket: Ticket,
  contact: Contact,
  {
    wbot,
    messageMedia,
    userId,
    mediaInfo,
    skipWebsocket
  }: VerifyMediaMessageOptions = {}
): Promise<Message> => {
  const io = getIO();
  const quotedMsg = await verifyQuotedMessage(msg, ticket, wbot);

  const thumbnailMsg = messageMedia || msg?.message?.extendedTextMessage;
  const thumbnailMedia =
    thumbnailMsg && (await downloadThumbnail(thumbnailMsg));
  const media =
    !mediaInfo &&
    (await downloadMedia(
      getUnpackedMessage(msg),
      wbot,
      ticket,
      msg.key?.fromMe
    ));

  if (!mediaInfo && !media && !thumbnailMedia) {
    throw new Error("ERR_WAPP_DOWNLOAD_MEDIA");
  }

  let mediaUrl = mediaInfo?.mediaUrl || null;
  if (media) {
    mediaUrl = await saveMediaToFile(media, { destination: ticket });
  }

  let thumbnailUrl = null;
  if (thumbnailMedia) {
    thumbnailUrl = await saveMediaToFile(thumbnailMedia, {
      destination: ticket
    });
  }

  const mimetype = mediaInfo?.mimetype || media?.mimetype || "";
  const mediaType = mimetype.split("/")[0];
  const filename = mediaInfo?.filename || media?.filename || "file.bin";

  let body = await getBodyMessage(msg?.message);

  if (
    mediaType === "audio" &&
    (await GetCompanySetting(
      ticket.companyId,
      "audioTranscriptions",
      "disabled"
    )) === "enabled"
  ) {
    try {
      const apiKey = await resolveCredential(ticket.companyId, "openAiKey");
      const provider = await GetCompanySetting(
        ticket.companyId,
        "aiProvider",
        "openai"
      );
      if (apiKey) {
        const audioTranscription = await transcriber(
          mediaUrl.startsWith("http")
            ? mediaUrl
            : `${getPublicPath()}/${mediaUrl}`,
          { apiKey, provider },
          filename
        );
        if (audioTranscription) {
          body = audioTranscription;
        }
      }
    } catch {
      // A missing master key must not prevent storing the received audio.
      logger.error(
        { companyId: ticket.companyId },
        "Audio transcription unavailable"
      );
    }
  }

  const messageData = {
    id: msg.key.id,
    ticketId: ticket.id,
    userId,
    contactId: msg.key.fromMe ? undefined : contact.id,
    body: body || "",
    fromMe: msg.key.fromMe,
    read: msg.key.fromMe,
    mediaUrl,
    mediaType,
    thumbnailUrl,
    quotedMsgId: quotedMsg?.id,
    ack: msg.status || 0,
    remoteJid: msg.key.remoteJid,
    participant: msg.key.participant,
    dataJson: JSON.stringify(msg)
  };

  const newMessage = await CreateMessageService({
    lastMessage: `📎 ${filename}`.slice(0, 255),
    messageData,
    companyId: ticket.companyId,
    skipWebsocket
  });

  if (newMessage === null) return null;
  if (!msg.key.fromMe && ticket.status === "closed") {
    await updateTicket(ticket, { status: "pending" });
    await ticket.reload({
      include: [
        { model: Queue, as: "queue" },
        { model: User, as: "user" },
        { model: Contact, as: "contact" }
      ]
    });

    await emitTicketContext(
      io,
      ticket.id,
      `company-${ticket.companyId}-ticket`,
      {
        action: "delete",
        ticket,
        ticketId: ticket.id
      },
      [`company-${ticket.companyId}-closed`, `queue-${ticket.queueId}-closed`]
    );

    await emitTicketContext(
      io,
      ticket.id,
      `company-${ticket.companyId}-ticket`,
      {
        action: "update",
        ticket,
        ticketId: ticket.id
      },
      [
        `company-${ticket.companyId}-${ticket.status}`,
        `queue-${ticket.queueId}-${ticket.status}`,
        ticket.id.toString()
      ]
    );
  }

  return newMessage;
};

// A URL preview is optional. Persist the WhatsApp id and the text first,
// then enrich only the saved row; a failed preview must not trigger a resend.
const saveLinkPreview = async (
  preview: ThumbnailMessage,
  message: Message,
  ticket: Ticket
) => {
  const image = await downloadThumbnail(preview);
  if (!image) return;
  const thumbnailUrl = await saveMediaToFile(image, { destination: ticket });
  await message.update({ thumbnailUrl });
  await message.reload();
  await emitTicketContext(
    getIO(),
    ticket.id,
    `company-${ticket.companyId}-appMessage`,
    { action: "update", message },
    [ticket.id.toString()]
  );
};

export const verifyMessage = async (
  msg: proto.IWebMessageInfo,
  ticket: Ticket,
  contact: Contact,
  { userId, skipWebsocket }: VerifyMessageOptions = {}
) => {
  const io = getIO();
  const quotedMsg = await verifyQuotedMessage(msg, ticket);
  const body = await getBodyMessage(msg?.message);

  const messageData = {
    id: msg.key.id,
    ticketId: ticket.id,
    userId,
    contactId: msg.key.fromMe ? undefined : contact.id,
    body,
    fromMe: msg.key.fromMe,
    mediaType: msg.message.reactionMessage ? "reactionMessage" : null,
    read: msg.key.fromMe,
    quotedMsgId: quotedMsg?.id,
    ack: msg.status || 0,
    remoteJid: msg.key.remoteJid,
    participant: msg.key.participant,
    dataJson: JSON.stringify(msg),
    isEdited: false
  };

  const newMessage = await CreateMessageService({
    lastMessage: (body || "").substring(0, 255).replace(/\n/g, " "),
    messageData,
    companyId: ticket.companyId,
    skipWebsocket
  });

  if (newMessage === null) return null;
  if (!msg.key.fromMe && ticket.status === "closed") {
    await updateTicket(ticket, { status: "pending" });
    await ticket.reload({
      include: [
        { model: Queue, as: "queue" },
        { model: User, as: "user" },
        { model: Contact, as: "contact" }
      ]
    });

    await emitTicketContext(
      io,
      ticket.id,
      `company-${ticket.companyId}-ticket`,
      {
        action: "delete",
        ticket,
        ticketId: ticket.id
      },
      [`company-${ticket.companyId}-closed`, `queue-${ticket.queueId}-closed`]
    );

    await emitTicketContext(
      io,
      ticket.id,
      `company-${ticket.companyId}-ticket`,
      {
        action: "update",
        ticket,
        ticketId: ticket.id
      },
      [
        `company-${ticket.companyId}-${ticket.status}`,
        `queue-${ticket.queueId}-${ticket.status}`,
        ticket.id.toString()
      ]
    );
  }

  const preview = msg.message?.extendedTextMessage;
  if (preview?.thumbnailDirectPath && newMessage) {
    void saveLinkPreview(preview, newMessage, ticket).catch(() =>
      logger.warn(
        { ticketId: ticket.id },
        "Link preview unavailable; message saved"
      )
    );
  }
  return newMessage;
};

export const verifyEditedMessage = async (
  msg: proto.IMessage,
  ticket: Ticket,
  msgId: string
) => {
  const editedText =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.documentWithCaptionMessage?.message?.documentMessage?.caption;

  if (!editedText) return;

  const editedMsg = await Message.findOne({
    where: { id: msgId, ticketId: ticket.id, companyId: ticket.companyId }
  });
  if (!editedMsg || editedMsg.body === editedText) return;
  const messageData = {
    id: editedMsg.id,
    ticketId: editedMsg.ticketId,
    contactId: editedMsg.contactId,
    body: editedText,
    fromMe: editedMsg.fromMe,
    mediaType: editedMsg.mediaType,
    read: editedMsg.read,
    quotedMsgId: editedMsg.quotedMsgId,
    ack: editedMsg.ack,
    remoteJid: editedMsg.remoteJid,
    participant: editedMsg.participant,
    dataJson: editedMsg.dataJson,
    isEdited: true
  };

  const oldMessage = {
    messageId: messageData.id,
    body: editedMsg.body,
    ticketId: editedMsg.ticketId
  };

  await OldMessage.upsert(oldMessage);

  await ticket.update({
    lastMessage: messageData.body
  });

  await CreateMessageService({ messageData, companyId: ticket.companyId });

  const io = getIO();

  await emitTicketContext(
    io,
    ticket.id,
    `company-${ticket.companyId}-ticket`,
    {
      action: "update",
      ticket,
      ticketId: ticket.id
    },
    [`company-${ticket.companyId}-${ticket.status}`, ticket.id.toString()]
  );
};

const markEditedMessageWithError = async (ticket: Ticket, msgId: string) => {
  const editedMsg = await Message.findOne({
    where: { id: msgId, ticketId: ticket.id, companyId: ticket.companyId }
  });
  if (!editedMsg) {
    return;
  }

  const editErrorLabel = _t("Failed to process message edit", ticket);
  const errorBody = editedMsg.body
    ? `${editedMsg.body}\n[${editErrorLabel}]`
    : `[${editErrorLabel}]`;

  const messageData = {
    id: editedMsg.id,
    ticketId: editedMsg.ticketId,
    contactId: editedMsg.contactId,
    body: errorBody,
    fromMe: editedMsg.fromMe,
    mediaType: editedMsg.mediaType,
    read: editedMsg.read,
    quotedMsgId: editedMsg.quotedMsgId,
    ack: editedMsg.ack,
    remoteJid: editedMsg.remoteJid,
    participant: editedMsg.participant,
    dataJson: editedMsg.dataJson,
    isEdited: true
  };

  const oldMessage = {
    messageId: messageData.id,
    body: editedMsg.body,
    ticketId: editedMsg.ticketId
  };

  await OldMessage.upsert(oldMessage);

  await ticket.update({
    lastMessage: messageData.body.substring(0, 255).replace(/\n/g, " ")
  });

  await CreateMessageService({ messageData, companyId: ticket.companyId });

  const io = getIO();

  await emitTicketContext(
    io,
    ticket.id,
    `company-${ticket.companyId}-ticket`,
    {
      action: "update",
      ticket,
      ticketId: ticket.id
    },
    [`company-${ticket.companyId}-${ticket.status}`, ticket.id.toString()]
  );
};

export const verifyDeleteMessage = async (
  msg: proto.Message.IProtocolMessage,
  ticket: Ticket
) => {
  const message = await Message.findByPk(msg.key.id, {
    include: [
      "contact",
      {
        model: Ticket,
        include: [
          {
            model: Contact
          }
        ]
      }
    ]
  });

  if (!message) {
    return;
  }

  await message.update({
    isDeleted: true
  });

  const io = getIO();
  await emitTicketContext(
    io,
    message.ticketId,
    `company-${ticket.companyId}-appMessage`,
    {
      action: "create",
      message,
      ticket: message.ticket,
      contact: message.ticket.contact
    },
    [
      message.ticketId.toString(),
      `company-${ticket.companyId}-${message.ticket.status}`,
      `company-${ticket.companyId}-notification`
    ]
  );
};

const quickMessage = async (
  wbot: Session,
  ticket: Ticket,
  text: string,
  saveOnTicket = false
) => {
  const debouncedSentMessage = debounce(
    async () => {
      const sentMessage = await wbot.sendMessage(getJidOf(ticket.contact), {
        text: `\u200e${text}`
      });
      if (saveOnTicket) {
        verifyMessage(sentMessage, ticket, ticket.contact);
      }
    },
    1000,
    ticket.id
  );
  debouncedSentMessage();
};

const isValidMsg = (msg: proto.IWebMessageInfo): boolean => {
  if (msg.key.remoteJid === "status@broadcast") return false;
  try {
    const msgType = getTypeMessage(msg);
    if (!msgType) {
      return false;
    }

    const ifType =
      msgType === "conversation" ||
      msgType === "editedMessage" ||
      msgType === "secretEncryptedMessage" ||
      msgType === "extendedTextMessage" ||
      msgType === "audioMessage" ||
      msgType === "videoMessage" ||
      msgType === "imageMessage" ||
      msgType === "documentMessage" ||
      msgType === "documentWithCaptionMessage" ||
      msgType === "stickerMessage" ||
      msgType === "buttonsResponseMessage" ||
      msgType === "buttonsMessage" ||
      msgType === "templateButtonReplyMessage" ||
      msgType === "messageContextInfo" ||
      msgType === "locationMessage" ||
      msgType === "liveLocationMessage" ||
      msgType === "contactMessage" ||
      msgType === "voiceMessage" ||
      msgType === "mediaMessage" ||
      msgType === "contactsArrayMessage" ||
      msgType === "reactionMessage" ||
      msgType === "ephemeralMessage" ||
      msgType === "protocolMessage" ||
      msgType === "listResponseMessage" ||
      msgType === "listMessage" ||
      msgType === "templateMessage" ||
      msgType === "interactiveMessage" ||
      msgType === "viewOnceMessage" ||
      msgType === "viewOnceMessageV2";

    if (!ifType) {
      logger.warn(`#### Nao achou o type em isValidMsg: ${msgType}
${JSON.stringify(msg?.message)}`);
      Sentry.setExtra("Mensagem", { BodyMsg: msg.message, msg, msgType });
      Sentry.captureException(new Error("Novo Tipo de Mensagem em isValidMsg"));
    }

    return !!ifType;
  } catch (error) {
    Sentry.setExtra("Error isValidMsg", { msg });
    Sentry.captureException(error);
    return false;
  }
};

const emojiNumberOption = (number: number): string => {
  const numEmojis = [
    "0️⃣",
    "1️⃣",
    "2️⃣",
    "3️⃣",
    "4️⃣",
    "5️⃣",
    "6️⃣",
    "7️⃣",
    "8️⃣",
    "9️⃣",
    "🔟"
  ];

  return number <= 10 ? numEmojis[number] : `[ ${number} ]`;
};

const sendMenu = async (
  wbot: Session,
  ticket: Ticket,
  currentOption: Queue | QueueOption,
  sendBackToMain = true
) => {
  const message =
    currentOption instanceof Queue
      ? (currentOption as Queue).greetingMessage
      : (currentOption as QueueOption).message;
  const menuOptions = currentOption.options.filter(
    option => option.queueId == null || option.queueId === ticket.queueId
  );

  const botText = async () => {
    const showNumericIcons =
      menuOptions.length <= 10 &&
      (await GetCompanySetting(
        ticket.companyId,
        "showNumericIcons",
        "disabled"
      )) === "enabled";

    let options = "";

    menuOptions.forEach(option => {
      options += showNumericIcons
        ? `${emojiNumberOption(Number(option.option))} - `
        : `*[ ${option.option} ]* - `;
      options += `${option.title}\n`;
    });

    if (sendBackToMain) {
      options += `\n${showNumericIcons ? "#️⃣" : "[ # ]"} - ${_t(
        "Back to Main Menu",
        ticket
      )}`;
    }

    const textMessage = {
      text: formatBody(`${message}\n\n${options}`, ticket)
    };

    const sendMsg = await wbot.sendMessage(getJidOf(ticket), textMessage);

    await verifyMessage(sendMsg, ticket, ticket.contact);
  };

  await botText();
};

export const startQueue = async (
  wbot: Session,
  ticket: Ticket,
  queue: Queue = null,
  sendBackToMain = true,
  assignFromSectorMenu = false
) => {
  if (!queue) {
    queue = await Queue.findOne({
      where: { id: ticket.queueId, companyId: ticket.companyId },
      include: [
        {
          model: QueueOption,
          as: "options",
          where: { parentId: null },
          required: false
        }
      ],
      order: [["options", "option", "ASC"]]
    });
  }

  if (
    !queue ||
    (ticket.channel === "whatsapp" &&
      (ticket.whatsappId !== wbot.id ||
        !(await IsWhatsAppQueueLinked(ticket.companyId, wbot.id, queue.id))))
  ) {
    return;
  }

  const { companyId } = ticket;
  let chatbot = false;

  if (queue?.options) {
    chatbot = queue.options.length > 0;
  }
  if (assignFromSectorMenu) {
    const routed = await assignGeneralTriageDestination(ticket, {
      id: queue.id,
      chatbot,
      isGeneral: false
    });
    if (!routed) return;
    ticket = routed;
  } else {
    ({ ticket } = await UpdateTicketService({
      ticketData: { queueId: queue.id, chatbot, status: "pending" },
      ticketId: ticket.id,
      companyId: ticket.companyId,
      dontRunChatbot: true
    }));
  }
  const { contact } = ticket;

  // do not process queue if company is not compliant with payments
  if (!(await checkCompanyCompliant(companyId))) {
    return;
  }

  let filePath = null;
  let optionsMsg = null;

  if (queue.mediaPath !== null && queue.mediaPath !== "") {
    filePath = path.resolve("public", queue.mediaPath);

    // check if file not exists
    if (!fs.existsSync(filePath)) {
      filePath = null;
    }
  }

  if (filePath) {
    optionsMsg = await getMessageFileOptions(queue.mediaName, filePath);
  }

  /* Tratamento para envio de mensagem quando a fila está fora do expediente */
  let currentSchedule: ScheduleResult;

  const scheduleType = await GetCompanySetting(
    companyId,
    "scheduleType",
    "disabled"
  );

  if (scheduleType === "queue") {
    currentSchedule = await VerifyCurrentSchedule(ticket.companyId, queue.id);

    if (
      !isNil(currentSchedule) &&
      (!currentSchedule || currentSchedule.inActivity === false)
    ) {
      outOfHoursCache.set(`ticket-${ticket.id}`, true);
      const outOfHoursMessage =
        queue.outOfHoursMessage?.trim() ||
        "Estamos fora do horário de expediente";
      const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
        text: formatBody(outOfHoursMessage, ticket)
      });
      await verifyMessage(sentMessage, ticket, contact);
      const outOfHoursAction = await GetCompanySetting(
        companyId,
        "outOfHoursAction",
        "pending"
      );
      await UpdateTicketService({
        ticketData: {
          queueId: queue.id,
          chatbot: false,
          status: outOfHoursAction
        },
        ticketId: ticket.id,
        companyId: ticket.companyId
      });
      return;
    }
  }

  if (queue.options.length === 0) {
    if (queue.greetingMessage?.trim()) {
      const body = formatBody(`${queue.greetingMessage.trim()}`, ticket);

      if (filePath) {
        optionsMsg.caption = body;
      } else {
        const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
          text: body
        });
        await verifyMessage(sentMessage, ticket, contact);
        return;
      }
    }

    if (filePath) {
      const sentMediaMessage = await wbot.sendMessage(getJidOf(ticket), {
        ...optionsMsg
      });
      await verifyMediaMessage(sentMediaMessage, ticket, contact);
    }
  } else {
    if (filePath) {
      const sentMediaMessage = await wbot.sendMessage(getJidOf(ticket), {
        ...optionsMsg
      });
      await verifyMediaMessage(sentMediaMessage, ticket, contact);
    }
    await sendMenu(wbot, ticket, queue, sendBackToMain);
  }
};

const verifyQueue = async (
  wbot: Session,
  msg: proto.IWebMessageInfo | null,
  ticket: Ticket,
  _contact: Contact,
  configuredGeneralQueueId?: number | null
) => {
  const whatsapp = await ShowWhatsAppService(wbot.id!, {
    companyId: ticket.companyId
  });

  if (!whatsapp) {
    throw new Error("ERR_NO_WAPP_FOUND");
  }

  if (ticket.status !== "pending" || ticket.queueId || ticket.userId) return;
  const { queues, greetingMessage } = whatsapp;

  if (queues.length === 1) {
    await startQueue(wbot, ticket, head(queues), false);
    return;
  }

  const showNumericIcons =
    queues.length <= 10 &&
    (await GetCompanySetting(
      ticket.companyId,
      "showNumericIcons",
      "disabled"
    )) === "enabled";

  const generalQueueId =
    configuredGeneralQueueId === undefined
      ? await readGeneralTriageQueueId(ticket.companyId)
      : configuredGeneralQueueId;
  const generalQueue = queues.find(queue => queue.id === generalQueueId);
  // queues come in the menu order saved for the channel (ShowWhatsAppService)
  const selectedOption = msg ? await getBodyMessage(msg?.message) : null;
  const chosenQueue = pickMenuQueue(queues, selectedOption, generalQueue);

  const botText = async () => {
    const options = formatQueueMenu(
      queues,
      showNumericIcons ? emojiNumberOption : undefined
    );

    const textMessage = {
      text: formatBody(`${greetingMessage}\n\n${options}`, ticket)
    };

    const sendMsg = await wbot.sendMessage(getJidOf(ticket), textMessage);

    await verifyMessage(sendMsg, ticket, ticket.contact);
  };

  if (generalQueue && chosenQueue?.id === generalQueue.id) {
    await assignGeneralTriageDestination(ticket, {
      id: generalQueue.id,
      chatbot: false,
      isGeneral: true
    });
    await ticket.reload({ include: ["queue"] });
  } else if (chosenQueue) {
    await startQueue(wbot, ticket, chosenQueue, true, Boolean(generalQueue));
    if (generalQueue) await ticket.reload({ include: ["queue"] });
  } else if (generalQueue) {
    const compliant = await checkCompanyCompliant(ticket.companyId);
    if (
      (await startGeneralTriageWait(ticket, compliant)) &&
      compliant &&
      (await claimGeneralTriageMenu(ticket))
    ) {
      await botText();
    }
    await ticket.reload({ include: ["queue"] });
  } else {
    await botText();
    await updateTicket(ticket, {
      chatbot: true
    });
  }
};

const handleRating = async (
  rate: number,
  ticket: Ticket,
  ticketTraking: TicketTraking,
  wbot: Session
) => {
  const whatsapp = await ShowWhatsAppService(ticket.whatsappId, {
    companyId: ticket.companyId
  });

  if (!whatsapp) {
    throw new Error("ERR_NO_WAPP_FOUND");
  }

  await UserRating.create({
    ticketId: ticketTraking.ticketId,
    companyId: ticketTraking.companyId,
    userId: ticketTraking.userId,
    rate
  });

  if (
    ticket.whatsappId !== wbot.id ||
    (ticket.queueId &&
      !(await IsWhatsAppQueueLinked(ticket.companyId, wbot.id, ticket.queueId)))
  ) {
    await ticketTraking.update({ rated: true });
    return;
  }

  const complationMessage =
    whatsapp.complationMessage?.trim() || _t("Service completed", ticket);

  const text = formatBody(`\u200e${complationMessage}`, ticket);

  await ticketTraking.update({ rated: true });
  await wbot
    .sendMessage(getJidOf(ticket), { text })
    .catch(e => logger.error({ e }, "error sending message"));
};

const handleChartbot = async (
  ticket: Ticket,
  msg: WAMessage,
  wbot: Session,
  dontReadTheFirstQuestion = false
) => {
  const queue = await Queue.findOne({
    where: { id: ticket.queueId, companyId: ticket.companyId },
    include: [
      {
        model: QueueOption,
        as: "options",
        where: { parentId: null }
      }
    ],
    order: [["options", "option", "ASC"]]
  });

  if (
    !queue ||
    ticket.whatsappId !== wbot.id ||
    !(await IsWhatsAppQueueLinked(ticket.companyId, wbot.id, queue.id))
  ) {
    return;
  }

  if (
    ticket.queueOptionId &&
    (await authorizeQueueOption(ticket.queueOptionId, ticket.companyId)).queue
      .id !== queue.id
  ) {
    return;
  }

  const messageBody = await getBodyMessage(msg?.message);

  if (messageBody === "#") {
    // voltar para o menu inicial
    await updateTicket(ticket, {
      queueOptionId: null,
      chatbot: false,
      queueId: null
    });
    await verifyQueue(wbot, msg, ticket, ticket.contact);
    return;
  }

  // voltar para o menu anterior
  if (!isNil(queue) && !isNil(ticket.queueOptionId) && messageBody === "#") {
    const option = await QueueOption.findByPk(ticket.queueOptionId);
    await ticket.update({ queueOptionId: option?.parentId });

    // escolheu uma opção
  } else if (!isNil(queue) && !isNil(ticket.queueOptionId)) {
    const childOptions = {
      parentId: ticket.queueOptionId,
      [Op.or]: [{ queueId: null }, { queueId: queue.id }]
    };
    const count = await QueueOption.count({
      where: childOptions
    });
    let option: QueueOption = null;
    if (count === 1) {
      option = await QueueOption.findOne({
        where: childOptions
      });
    } else {
      option = await QueueOption.findOne({
        where: {
          ...childOptions,
          option: messageBody || ""
        }
      });
    }
    if (option) {
      await ticket.update({ queueOptionId: option?.id });
      // if (option.mediaPath !== null && option.mediaPath !== "")  {

      //   const filePath = path.resolve("public", option.mediaPath);

      //   const optionsMsg = await getMessageOptions(option.mediaName, filePath);

      //   let sentMessage = await wbot.sendMessage(`${ticket.contact.number}@${ticket.isGroup ? "g.us" : "s.whatsapp.net"}`, { ...optionsMsg });

      //   await verifyMediaMessage(sentMessage, ticket, ticket.contact);
      // }
    }

    // não linha a primeira pergunta
  } else if (
    !isNil(queue) &&
    isNil(ticket.queueOptionId) &&
    !dontReadTheFirstQuestion
  ) {
    const option = queue?.options.find(o => o.option === messageBody);
    if (option) {
      await ticket.update({ queueOptionId: option?.id });
    } else if (
      (await GetCompanySetting(
        ticket.companyId,
        "chatbotAutoExit",
        "disabled"
      )) === "enabled"
    ) {
      // message didn't identified an option and company setting to exit chatbot
      await updateTicket(ticket, { chatbot: false });
      const whatsapp = await Whatsapp.findByPk(ticket.whatsappId);
      if (whatsapp.transferMessage) {
        const body = formatBody(`${whatsapp.transferMessage}`, ticket);
        await SendWhatsAppMessage({ body, ticket });
      }
    } else {
      await sendMenu(wbot, ticket, queue);
    }
  }

  await ticket.reload();

  /* * /
  if (!isNil(queue) && isNil(ticket.queueOptionId)) {
    sendMenu(wbot, ticket, queue);
  } else /* */ if (
    ticket.queueId === queue.id &&
    !isNil(ticket.queueOptionId)
  ) {
    const { queue: optionQueue } = await authorizeQueueOption(
      ticket.queueOptionId,
      ticket.companyId
    );
    if (optionQueue.id !== queue.id) return;

    const currentOption = await QueueOption.findByPk(ticket.queueOptionId, {
      include: [
        {
          model: Queue,
          as: "forwardQueue",
          include: [
            {
              model: QueueOption,
              as: "options",
              where: { parentId: null },
              required: false
            }
          ]
        },
        {
          model: QueueOption,
          as: "options",
          required: false
        }
      ],
      order: [
        [
          Sequelize.cast(
            Sequelize.col("forwardQueue.options.option"),
            "INTEGER"
          ),
          "ASC"
        ],
        [Sequelize.cast(Sequelize.col("options.option"), "INTEGER"), "ASC"]
      ]
    });

    if (!currentOption) return;

    if (
      !currentOption.exitChatbot &&
      currentOption.forwardQueueId &&
      (!currentOption.forwardQueue ||
        !(await IsWhatsAppQueueLinked(
          ticket.companyId,
          wbot.id,
          currentOption.forwardQueueId
        )))
    ) {
      return;
    }

    let filePath = null;
    let optionsMsg = null;
    if (currentOption.mediaPath !== null && currentOption.mediaPath !== "") {
      filePath = path.resolve("public", currentOption.mediaPath);
      if (!fs.existsSync(filePath)) {
        filePath = null;
      }
    }

    if (filePath) {
      optionsMsg = await getMessageFileOptions(
        currentOption.mediaName,
        filePath
      );
    }

    if (currentOption.exitChatbot || currentOption.forwardQueueId) {
      const text = formatBody(`${currentOption.message.trim()}`, ticket);

      if (filePath) {
        optionsMsg.caption = text || undefined;
        const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
          ...optionsMsg
        });
        await verifyMediaMessage(sentMessage, ticket, ticket.contact);
      } else if (text) {
        const sendMsg = await wbot.sendMessage(getJidOf(ticket), { text });
        await verifyMessage(sendMsg, ticket, ticket.contact);
      }

      if (currentOption.exitChatbot) {
        await updateTicket(ticket, {
          chatbot: false,
          queueOptionId: null
        });
      } else if (currentOption.forwardQueueId) {
        await startQueue(wbot, ticket, currentOption.forwardQueue);
      }
      return;
    }

    if (filePath) {
      const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
        ...optionsMsg
      });
      await verifyMediaMessage(sentMessage, ticket, ticket.contact);
    }

    if (currentOption.options.length > -1) {
      await sendMenu(wbot, ticket, currentOption);
    }
  }
};

const handleMessage = async (
  msg: WAMessage,
  wbot: Session,
  companyId: number,
  queueId?: number
): Promise<void> => {
  if (!isValidMsg(msg)) return;

  if (msg.message?.ephemeralMessage) {
    msg.message = msg.message.ephemeralMessage.message;
  }

  try {
    let msgContact: IMe;
    let groupContact: Contact | undefined;

    const isGroup = msg.key.remoteJid?.endsWith("@g.us");

    if (isGroup) {
      const msgIsGroupBlock = await Setting.findOne({
        where: {
          companyId,
          key: "CheckMsgIsGroup"
        }
      });

      if (!msgIsGroupBlock || msgIsGroupBlock.value === "enabled") {
        return;
      }
    }

    const bodyMessage = await getBodyMessage(msg?.message);
    const msgType = getTypeMessage(msg);

    const unpackedMessage = getUnpackedMessage(msg);
    const messageMedia = unpackedMessage && getMessageMedia(unpackedMessage);
    if (msg.key.fromMe) {
      if (bodyMessage?.startsWith("\u200e")) return;

      if (
        !messageMedia &&
        msgType !== "conversation" &&
        msgType !== "extendedTextMessage" &&
        msgType !== "vcard" &&
        msgType !== "protocolMessage"
      )
        return;
      msgContact = await getContactMessage(msg, wbot);
    } else {
      msgContact = await getContactMessage(msg, wbot);
    }

    if (isGroup) {
      groupContact = await wbotMutex.runExclusive(async () => {
        // The cache is shared across all WhatsApp sessions/companies in this
        // process, so the key MUST be scoped by connection (whatsappId).
        // Otherwise a group contact resolved for one connection could be reused
        // to create tickets for another connection/company that participates in
        // the same group. Scoping by whatsappId also keeps connections of the
        // same company independent when they share group membership.
        const cacheKey = `${wbot.id}:${msg.key.remoteJid}`;
        let result = groupContactCache.get(cacheKey);
        if (!result || result.companyId !== companyId) {
          const groupMetadata = await wbot.groupMetadata(msg.key.remoteJid);
          const msgGroupContact = {
            id: groupMetadata.id,
            name: groupMetadata.subject
          };
          result = await verifyContact(msgGroupContact, wbot, companyId);
          groupContactCache.set(cacheKey, result);
        }
        return result;
      });
    }

    const whatsapp = await ShowWhatsAppService(wbot.id!, { companyId });

    if (!whatsapp) {
      throw new Error("ERR_NO_WAPP_FOUND");
    }

    const contact = await verifyContact(msgContact, wbot, companyId);

    if (!msg.key.fromMe && !contact.isGroup && !isGroup) {
      const userRatingEnabled =
        (await GetCompanySetting(companyId, "userRating", "")) === "enabled";

      const ticketTracking =
        userRatingEnabled &&
        (await TicketTraking.findOne({
          where: {
            whatsappId: whatsapp.id,
            companyId,
            rated: false,
            expired: false,
            ratingAt: { [Op.not]: null }
          },
          include: [
            {
              model: Ticket,
              where: {
                status: "closed",
                contactId: contact.id,
                companyId
              },
              include: [
                {
                  model: Contact
                },
                {
                  model: User
                },
                {
                  model: Queue
                }
              ]
            }
          ]
        }));

      if (ticketTracking) {
        try {
          /**
           * Tratamento para avaliação do atendente
           */

          logger.debug(
            { ticketTracking },
            `start handling tracking rating for ticket ${ticketTracking.ticketId}`
          );

          const reply =
            msgType === "conversation" || msgType === "extendedTextMessage"
              ? bodyMessage?.trim()
              : "";
          if (/^[1-5]$/.test(reply)) {
            await handleRating(
              Number(reply),
              ticketTracking.ticket,
              ticketTracking,
              wbot
            );
            return;
          }
          if (reply === "!") {
            // abort rating and reopen ticket
            logger.debug(
              `ticket ${ticketTracking.ticketId} reopen by contact request`
            );
            await ticketTracking.update({
              ratingAt: null
            });
            await updateTicket(ticketTracking.ticket, {
              status: "open",
              userId: ticketTracking.userId
            });
            quickMessage(
              wbot,
              ticketTracking.ticket,
              _t("Service reopened", ticketTracking.ticket),
              true
            );
            return;
          }
          // Any other input belongs to the client, including short help
          // requests, voice notes, and media with numeric captions.
          await ticketTracking.update({ expired: true });
        } catch (e) {
          Sentry.captureException(e);
          console.log(e);
        }
      }
    }

    const scheduleType = await GetCompanySetting(
      companyId,
      "scheduleType",
      "disabled"
    );

    const outOfHoursAction = await GetCompanySetting(
      companyId,
      "outOfHoursAction",
      "pending"
    );
    let currentSchedule: ScheduleResult = null;

    if (scheduleType === "company") {
      currentSchedule = await VerifyCurrentSchedule(companyId);
    }

    let defaultQueue: Queue;

    if (
      (msg.key.fromMe ||
        contact.disableBot ||
        currentSchedule?.inActivity === false) &&
      !contact.isGroup &&
      whatsapp.queues.length === 1
    ) {
      defaultQueue = await Queue.findByPk(whatsapp.queues[0].id);
    }

    const findOnly = [
      "reactionMessage",
      "stickerMessage",
      "editedMessage",
      "protocolMessage"
    ].includes(msgType);

    const {
      ticket,
      justCreated,
      queueRepaired,
      previousQueueId,
      startInboundQueue
    } = await FindOrCreateTicketService(contact, wbot.id!, companyId, {
      groupContact,
      // Unread state is updated atomically with the first message insert.
      incrementUnread: false,
      findOnly,
      inboundQueueIds: msg.key.fromMe
        ? undefined
        : whatsapp.queues.map(queue => queue.id),
      outgoing: Boolean(msg.key.fromMe) && !groupContact,
      queue: whatsapp.queues.find(queue => queue.id === queueId) ?? defaultQueue
    });

    if (!ticket) {
      return;
    }

    if (queueRepaired) {
      try {
        await revokeTicketContextRooms(getIO(), ticket.id);
        await invalidateTicketNotifications(getIO(), ticket, previousQueueId);
      } catch {
        logger.warn(
          { ticketId: ticket.id },
          "Could not revoke stale ticket rooms"
        );
      }
    }

    // voltar para o menu inicial

    if (
      bodyMessage === "#" &&
      !isGroup &&
      !msg.key.fromMe &&
      ticket.status === "pending" &&
      !ticket.userId
    ) {
      await updateTicket(ticket, {
        queueOptionId: null,
        chatbot: false,
        queueId: null
      });
      await verifyQueue(wbot, msg, ticket, ticket.contact);
      return;
    }

    const mayAwaitSector =
      !msg.key.fromMe &&
      !isGroup &&
      !contact.disableBot &&
      ticket.status === "pending" &&
      !ticket.queueId &&
      !ticket.userId &&
      whatsapp.queues.length > 1;
    const generalTriageQueueId = mayAwaitSector
      ? await readGeneralTriageQueueId(companyId)
      : null;
    const awaitingConfiguredMenu = whatsapp.queues.some(
      queue => queue.id === generalTriageQueueId
    );
    const deferMessagePublish =
      justCreated || queueRepaired || awaitingConfiguredMenu;
    let newMessage: Message;

    if (messageMedia) {
      newMessage = await verifyMediaMessage(msg, ticket, contact, {
        wbot,
        messageMedia,
        skipWebsocket: deferMessagePublish
      });
    } else if (
      msg.message?.editedMessage?.message?.protocolMessage?.editedMessage
    ) {
      // message edited by Whatsapp App
      await verifyEditedMessage(
        msg.message.editedMessage.message.protocolMessage.editedMessage,
        ticket,
        msg.message.editedMessage.message.protocolMessage.key.id
      );
    } else if (msg.message?.protocolMessage?.editedMessage) {
      // message edited by Whatsapp Web
      await verifyEditedMessage(
        msg.message.protocolMessage.editedMessage,
        ticket,
        msg.message.protocolMessage.key.id
      );
    } else if (msg.message?.secretEncryptedMessage) {
      // message edited using secret encrypted payload
      const targetId = msg.message.secretEncryptedMessage.targetMessageKey?.id;

      if (!targetId) {
        logger.warn("[secretEnc] Message edit received without target id");
      } else {
        try {
          const originalDbMessage = await Message.findByPk(targetId);

          if (!originalDbMessage?.dataJson) {
            await markEditedMessageWithError(ticket, targetId);
          } else {
            let originalMsg: proto.IWebMessageInfo | null = null;

            try {
              originalMsg = JSON.parse(originalDbMessage.dataJson);
            } catch (error) {
              logger.warn(
                { error, targetId },
                "[secretEnc] Failed to parse original message dataJson"
              );
              throw error;
            }

            if (!originalMsg) {
              await markEditedMessageWithError(ticket, targetId);
            } else {
              const decryptedMessage = decryptMessageEdit(msg, originalMsg);

              if (
                decryptedMessage &&
                decryptedMessage.protocolMessage?.editedMessage
              ) {
                await verifyEditedMessage(
                  decryptedMessage.protocolMessage.editedMessage,
                  ticket,
                  targetId
                );
              } else {
                await markEditedMessageWithError(ticket, targetId);
              }
            }
          }
        } catch (error) {
          logger.error(
            { error, targetId },
            "[secretEnc] Failed to decrypt message edit"
          );
          await markEditedMessageWithError(ticket, targetId);
        }
      }
    } else if (msg.message?.protocolMessage?.type === 0) {
      await verifyDeleteMessage(msg.message.protocolMessage, ticket);
    } else {
      newMessage = await verifyMessage(msg, ticket, contact, {
        skipWebsocket: deferMessagePublish
      });
    }

    if (newMessage === null) return;
    const publishInboundChange = async () => {
      try {
        if (queueRepaired) {
          await ticket.reload();
          await websocketUpdateTicket(ticket);
        }
        if (deferMessagePublish && newMessage) {
          await newMessage.reload();
          await websocketCreateMessage(newMessage);
        }
      } catch {
        logger.warn(
          { ticketId: ticket.id },
          "Could not publish inbound update"
        );
      }
    };

    if (isGroup || contact.disableBot || msg.key.fromMe) {
      if (ticket.chatbot) {
        await updateTicket(ticket, { chatbot: false });
        await ticket.reload();
      }
      await publishInboundChange();
      return;
    }

    try {
      if (scheduleType) {
        const isOpenOnline =
          ticket.status === "open" && ticket.user.socketSessions.length > 0;
        const hasCurrentQueueRoute =
          !ticket.queueId ||
          whatsapp.queues.some(queue => queue.id === ticket.queueId);

        const avoidResend =
          !isOpenOnline && outOfHoursCache.get(`ticket-${ticket.id}`);

        if (scheduleType === "company" && !isOpenOnline) {
          if (
            !isNil(currentSchedule) &&
            (!currentSchedule || currentSchedule.inActivity === false)
          ) {
            if (!avoidResend && hasCurrentQueueRoute) {
              outOfHoursCache.set(`ticket-${ticket.id}`, true);
              const outOfHoursMessage =
                whatsapp.outOfHoursMessage.trim() ||
                _t("We are out of office hours right now", ticket);
              const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
                text: formatBody(outOfHoursMessage, ticket)
              });
              await verifyMessage(sentMessage, ticket, ticket.contact);
            }
            if (ticket.status !== "open") {
              const { ticket: updatedTicket } = await UpdateTicketService({
                ticketData: { chatbot: false, status: outOfHoursAction },
                ticketId: ticket.id,
                companyId: ticket.companyId
              });
              if (
                updatedTicket.status === "pending" &&
                !updatedTicket.queueId &&
                !updatedTicket.userId &&
                outOfHoursAction === "pending" &&
                awaitingConfiguredMenu
              ) {
                await startGeneralTriageWait(updatedTicket, false);
              }
            }
            await publishInboundChange();
            return;
          }
        }

        if (
          scheduleType === "queue" &&
          !startInboundQueue &&
          ticket.queueId &&
          hasCurrentQueueRoute &&
          !isOpenOnline
        ) {
          currentSchedule = await VerifyCurrentSchedule(
            companyId,
            ticket.queueId
          );
          const queue = await Queue.findOne({
            where: { id: ticket.queueId, companyId }
          });

          if (
            queue &&
            !isNil(currentSchedule) &&
            (!currentSchedule || currentSchedule.inActivity === false)
          ) {
            if (!avoidResend) {
              outOfHoursCache.set(`ticket-${ticket.id}`, true);
              const outOfHoursMessage =
                queue.outOfHoursMessage?.trim() ||
                _t("We are out of office hours right now", ticket);
              const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
                text: formatBody(outOfHoursMessage, ticket)
              });
              await verifyMessage(sentMessage, ticket, ticket.contact);
            }
            if (ticket.status !== "open") {
              await UpdateTicketService({
                ticketData: { chatbot: false, status: outOfHoursAction },
                ticketId: ticket.id,
                companyId: ticket.companyId
              });
            }
            await publishInboundChange();
            return;
          }
        }
      }
    } catch (e) {
      Sentry.captureException(e);
      console.log(e);
    }

    if (startInboundQueue) {
      await startQueue(wbot, ticket, whatsapp.queues[0], false);
    } else if (
      !ticket.queueId &&
      !isGroup &&
      !ticket.userId &&
      (!awaitingConfiguredMenu || !findOnly) &&
      whatsapp.queues.length >= 1
    ) {
      await verifyQueue(
        wbot,
        msg,
        ticket,
        ticket.contact,
        generalTriageQueueId
      );
    }

    const dontReadTheFirstQuestion = startInboundQueue || ticket.queue === null;

    await publishInboundChange();
    await ticket.reload();

    if (
      justCreated &&
      !whatsapp?.queues?.length &&
      !ticket.queueId &&
      !ticket.userId &&
      !isGroup
    ) {
      const message = await Message.findOne({
        where: {
          ticketId: ticket.id,
          fromMe: true
        },
        order: [["createdAt", "DESC"]]
      });

      if (message && message.body.includes(whatsapp.greetingMessage)) {
        return;
      }

      if (whatsapp.greetingMessage) {
        const debouncedSentMessage = debounce(
          async () => {
            await wbot.sendMessage(getJidOf(ticket), {
              text: formatBody(`${whatsapp.greetingMessage}`, ticket)
            });
          },
          1000,
          ticket.id
        );
        debouncedSentMessage();
        return;
      }
    }

    if (ticket.queue && ticket.chatbot) {
      await handleChartbot(ticket, msg, wbot, dontReadTheFirstQuestion);
    }
  } catch (err) {
    console.log(err);
    Sentry.captureException(err);
    logger.error(`Error handling whatsapp message: Err: ${err}`);
  }
};

const handleMsgAck = async (
  id: string,
  whatsappId: number,
  update: { status?: number; messageStubParameters?: string[] }
) => {
  if (
    !id ||
    !Number.isInteger(update?.status) ||
    update.status < 0 ||
    update.status > 5
  )
    return;

  const io = getIO();

  try {
    const messageToUpdate = await Message.findOne({
      where: {
        id
      },
      include: [
        "contact",
        {
          model: Message,
          as: "quotedMsg",
          include: ["contact"]
        },
        {
          model: Ticket,
          where: { whatsappId },
          required: true
        }
      ]
    });

    if (!messageToUpdate) {
      await recordCampaignReceipt(id, whatsappId, update.status);
      return;
    }
    if (update.status > 0 && update.status <= messageToUpdate.ack) return;

    let error: MessageErrorPayload;

    if (update.status === WAMessageStatus.ERROR) {
      logger.error({ id, whatsappId, update }, "Message failed to send.");

      error = {
        code: `ZAPITU-${update.status}`,
        message: update.messageStubParameters?.[1]
          ? update.messageStubParameters[1]
          : "Message failed to send",
        rawPayload: update
      };
    }

    // Another process can receive a newer ACK after findOne. The database
    // enforces monotonic progress even if the two writes arrive out of order.
    const [changed] = await Message.update(
      { ack: error ? -1 : update.status, error: error ?? null },
      {
        where: {
          id,
          ticketId: messageToUpdate.ticketId,
          companyId: messageToUpdate.companyId,
          ack: error ? { [Op.in]: [0, 1, 2] } : { [Op.lt]: update.status }
        }
      }
    );
    if (!changed) return;
    await messageToUpdate.reload();
    await emitTicketContext(
      io,
      messageToUpdate.ticketId,
      `company-${messageToUpdate.companyId}-appMessage`,
      {
        action: "update",
        message: messageToUpdate
      },
      [messageToUpdate.ticketId.toString()]
    );
  } catch (err) {
    Sentry.captureException(err);
    logger.error(`Error handling message ack. Err: ${err}`);
  }
};

const verifyRecentCampaign = async (
  message: proto.IWebMessageInfo,
  companyId: number,
  whatsappId: number
) => {
  const content = message.message?.ephemeralMessage?.message ?? message.message;
  const reply = (
    content?.conversation ||
    content?.extendedTextMessage?.text ||
    ""
  )
    .trim()
    .toLowerCase();
  const accepted = ["sim", "yes", "sí", "si"].includes(reply);
  if (!accepted && !["não", "nao", "no"].includes(reply)) return false;
  if (!message.key.fromMe && whatsappId) {
    const key = message.key as WAMessageKey;
    const remoteJid = key.remoteJid || "";

    if (remoteJid.endsWith("@g.us") || remoteJid === "status@broadcast") {
      return false;
    }

    const candidates = new Set<string>();
    const jids = [remoteJid, key.sender_pn].filter(Boolean) as string[];
    const addPhoneCandidates = (digits: string) => {
      if (!digits) {
        return;
      }

      const normalized = normalizePhone(digits);
      candidates.add(normalized.phone);

      if (normalized.wphone !== normalized.phone) {
        candidates.add(normalized.wphone);
      }
    };

    jids.forEach(jid => {
      const value = jid.trim();

      if (!value) {
        return;
      }

      if (value.endsWith("@lid")) {
        candidates.add(value);
        return;
      }

      if (value.endsWith("@s.whatsapp.net")) {
        const numberWithCountry = value.replace(/@s\.whatsapp\.net$/, "");
        const digits = numberWithCountry.replace(/\D/g, "");

        addPhoneCandidates(digits);
        return;
      }

      const digits = value.replace(/\D/g, "");

      addPhoneCandidates(digits);
    });

    if (!candidates.size) {
      return false;
    }

    const campaigns = await Campaign.findAll({
      where: {
        companyId,
        whatsappId,
        status: "EM_ANDAMENTO",
        confirmation: true
      }
    });
    if (campaigns.length) {
      const ids = campaigns.map(c => c.id);
      // More than one outstanding request is ambiguous. Treat the reply
      // as an ordinary inbound message instead of choosing a campaign.
      const pending = await CampaignShipping.findAll({
        where: {
          campaignId: { [Op.in]: ids },
          number: { [Op.in]: [...candidates] },
          confirmationRequestedAt: { [Op.ne]: null },
          deliveredAt: null,
          confirmation: null
        },
        limit: 2
      });
      if (pending.length !== 1) return false;
      const [shipping] = pending;
      const quotedId = content.extendedTextMessage?.contextInfo?.stanzaId;
      if (quotedId && shipping.requestMessageId !== quotedId) return false;
      const sentAt = Number(message.messageTimestamp);
      if (
        sentAt &&
        sentAt < Math.floor(shipping.confirmationRequestedAt.getTime() / 1000)
      )
        return false;
      const where = {
        id: shipping.id,
        campaignId: shipping.campaignId,
        confirmationRequestedAt: shipping.confirmationRequestedAt,
        deliveredAt: null,
        confirmation: null
      };
      const [changed] = await CampaignShipping.update(
        { confirmation: accepted, confirmedAt: accepted ? new Date() : null },
        { where }
      );
      if (!changed) return false;
      if (!accepted) {
        await publishCampaignProgress(shipping.campaignId).catch(() =>
          logger.warn("Could not publish campaign progress")
        );
        return true;
      }
      try {
        await campaignQueue.add(
          "DispatchConfirmedCampaign",
          { campaignShippingId: shipping.id, campaignId: shipping.campaignId },
          {
            jobId: "confirmation-" + shipping.id,
            delay: parseToMilliseconds(randomValue(0, 10)),
            removeOnComplete: true,
            removeOnFail: 100
          }
        );
      } catch (error) {
        await CampaignShipping.update(
          { confirmation: null, confirmedAt: null },
          { where: { ...where, confirmation: true } }
        );
        throw error;
      }
      return true;
    }
  }
  return false;
};

const filterMessages = (msg: WAMessage): boolean => {
  // receiving edited message
  if (msg.message?.protocolMessage?.editedMessage) return true;
  // receiving message deletion info
  if (msg.message?.protocolMessage?.type === 0) return true;
  // ignore other protocolMessages
  if (msg.message?.protocolMessage) return false;

  if (
    [
      WAMessageStubType.REVOKE,
      WAMessageStubType.E2E_DEVICE_CHANGED,
      WAMessageStubType.E2E_IDENTITY_CHANGED,
      WAMessageStubType.CIPHERTEXT
    ].includes(msg.messageStubType)
  )
    return false;

  return true;
};

const wbotMessageListener = async (
  wbot: Session,
  companyId: number
): Promise<void> => {
  try {
    wbot.ev.on("messages.upsert", async (messageUpsert: ImessageUpsert) => {
      logger.trace({ messageUpsert }, "wbotMessageListener: messages.upsert");
      const messages = messageUpsert.messages
        .filter(filterMessages)
        .map(msg => msg);

      if (!messages) return;

      await Promise.all(
        messages.map(async (message: proto.IWebMessageInfo) => {
          if (!message?.message) {
            logger.warn(
              { message },
              "wbotMessageListener: messages.upsert without supported content"
            );
            return;
          }

          try {
            await wbot.sendReceipts([message.key], undefined);
          } catch {
            logger.warn({ companyId }, "Failed to acknowledge inbound message");
          }
          try {
            if (await verifyRecentCampaign(message, companyId, wbot.id)) return;
          } catch {
            logger.warn(
              { companyId },
              "Could not record campaign confirmation"
            );
          }
          await handleMessage(message, wbot, companyId);
        })
      );
    });

    wbot.ev.on(
      "message-receipt.update",
      async (messageReceipt: { key: WAMessageKey }[]) => {
        logger.trace(
          { messageReceipt },
          "wbotMessageListener: message-receipt.update"
        );
        if (messageReceipt.length === 0) return;
        await Promise.all(
          messageReceipt.map(receipt =>
            ackMutex.runExclusive(() =>
              handleMsgAck(receipt.key.id, wbot.id, { status: 2 })
            )
          )
        );
      }
    );

    wbot.ev.on("messages.update", async (messageUpdate: WAMessageUpdate[]) => {
      logger.trace({ messageUpdate }, "wbotMessageListener: messages.update");
      if (messageUpdate.length === 0) return;
      await Promise.all(
        messageUpdate.map(message => {
          if (!message.key.fromMe) {
            void wbot
              .readMessages([message.key])
              .catch(() => logger.warn("Could not acknowledge read status"));
          }
          return ackMutex.runExclusive(() =>
            handleMsgAck(message.key.id, wbot.id, message.update)
          );
        })
      );
    });
  } catch (error) {
    Sentry.captureException(error);
    logger.error(`Error handling wbot message listener. Err: ${error}`);
  }
};

export { wbotMessageListener, handleMessage };
