import { Request, Response } from "express";
import AppError from "../errors/AppError";

import SetTicketMessagesAsRead from "../helpers/SetTicketMessagesAsRead";
import BindDefaultWhatsapp from "../helpers/BindDefaultWhatsapp";
import { assertNotImportedMessage } from "../helpers/ImportedMessage";
import { sanitizeMessageQuotePayload } from "../helpers/MessageQuotePrivacy";
import { isMessageSignatureRequired } from "../helpers/MessageSignature";
import { isEmptyUpload, sendUploadsInOrder } from "../helpers/UploadsInOrder";
import { getIO } from "../libs/socket";
import Queue from "../models/Queue";
import User from "../models/User";
import Whatsapp from "../models/Whatsapp";

import ListMessagesService, {
  MessageCursor
} from "../services/MessageServices/ListMessagesService";
import SearchMessagesService from "../services/MessageServices/SearchMessagesService";
import ShowPendingMessagePreviewService from "../services/MessageServices/ShowPendingMessagePreviewService";
import ShowTicketService from "../services/TicketServices/ShowTicketService";
import DeleteWhatsAppMessage from "../services/WbotServices/DeleteWhatsAppMessage";
import SendWhatsAppMedia from "../services/WbotServices/SendWhatsAppMedia";
import SendWhatsAppMessage from "../services/WbotServices/SendWhatsAppMessage";
import CheckContactNumber from "../services/WbotServices/CheckNumber";
import EditWhatsAppMessage from "../services/WbotServices/EditWhatsAppMessage";

import { logger } from "../utils/logger";
import { MessageData } from "../helpers/SendMessage";
import Message from "../models/Message";
import Contact from "../models/Contact";
import Ticket from "../models/Ticket";
import OldMessage from "../models/OldMessage";
import ForwardMessageService from "../services/MessageServices/ForwardMessageService";
import { getWbot } from "../libs/wbot";
import { verifyMessage } from "../services/WbotServices/wbotMessageListener";
import { getJidOf } from "../services/WbotServices/getJidOf";
import ShowContactService from "../services/ContactServices/ShowContactService";
import { verifyContact } from "../services/WbotServices/verifyContact";
import AuthorizeTicketContextService from "../services/TicketServices/AuthorizeTicketContextService";
import AuthorizeMessageContextService from "../services/MessageServices/AuthorizeMessageContextService";
import { emitTicketContext } from "../services/SocketServices/TicketContextSocketService";

type IndexQuery = {
  nextId?: string;
  markAsRead: string;
  minUpdatedAt?: string;
  aroundId?: string;
  aroundTicketId?: string;
  afterId?: string;
  afterTicketId?: string;
};

// Zap Komunick (RF-041): message IDs repeat between tickets of one client
const messageCursor = (
  id: unknown,
  ticketId: unknown
): MessageCursor | undefined => {
  if (id === undefined && ticketId === undefined) return undefined;
  const sourceTicketId = Number(ticketId);
  if (
    typeof id !== "string" ||
    !id ||
    !Number.isSafeInteger(sourceTicketId) ||
    sourceTicketId <= 0
  ) {
    throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
  }
  return { id, ticketId: sourceTicketId };
};

type ForwardData = {
  contactId: number;
  ticketId: number;
  messageId: string;
  queueId: number;
};

export const index = async (req: Request, res: Response): Promise<Response> => {
  const { ticketId } = req.params;
  const {
    nextId,
    markAsRead,
    minUpdatedAt,
    aroundId,
    aroundTicketId,
    afterId,
    afterTicketId
  } = req.query as IndexQuery;
  const { companyId } = req.user;

  const {
    count,
    messages,
    ticket,
    hasMore,
    nextId: responseNextId,
    newerCursor,
    hiddenHistory,
    historyTickets
  } = await ListMessagesService({
    nextId,
    ticketId,
    companyId,
    userId: req.user.id,
    minUpdatedAt,
    around: messageCursor(aroundId, aroundTicketId),
    after: messageCursor(afterId, afterTicketId)
  });

  if (ticket.channel === "whatsapp" && markAsRead === "true") {
    SetTicketMessagesAsRead(ticket);
  }

  return res.json({
    count,
    messages: messages.map(message =>
      sanitizeMessageQuotePayload(message.toJSON())
    ),
    ticket,
    hasMore,
    nextId: responseNextId,
    newerCursor,
    hiddenHistory,
    historyTickets
  });
};

// Zap Komunick: a word or a phrase inside the conversation (RF-041)
export const search = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { results, total, hasMore } = await SearchMessagesService({
    ticketId: req.params.ticketId,
    companyId: req.user.companyId,
    userId: req.user.id,
    term: req.query.searchParam,
    offset: req.query.offset
  });
  return res
    .set("Cache-Control", "private, no-store")
    .json({ results, total, hasMore });
};

export const historyByMessageId = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { messageId } = req.params;
  const { companyId } = req.user;

  const message = await Message.findOne({
    where: {
      id: messageId,
      companyId
    },
    attributes: ["id"],
    include: [
      {
        model: Ticket,
        as: "ticket",
        attributes: [
          "id",
          "companyId",
          "status",
          "userId",
          "queueId",
          "isGroup"
        ]
      }
    ]
  });

  if (!message) {
    throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
  }

  const ticket = message.ticket as Ticket;

  await AuthorizeTicketContextService(ticket.id, {
    userId: req.user.id,
    companyId
  });

  const oldMessages = await OldMessage.findAll({
    where: {
      messageId,
      ticketId: ticket.id
    },
    order: [["createdAt", "ASC"]]
  });

  return res.json({ oldMessages });
};

export const preview = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { messages, truncated } = await ShowPendingMessagePreviewService(
    req.params.ticketId,
    { userId: req.user.id, companyId: req.user.companyId }
  );
  // `preview` keeps the last received message for older clients.
  const lastReceived = [...messages].reverse().find(item => !item.fromMe);
  return res.set("Cache-Control", "private, no-store").json({
    preview: lastReceived
      ? { kind: lastReceived.kind, text: lastReceived.text }
      : null,
    messages,
    truncated
  });
};

export const store = async (req: Request, res: Response): Promise<Response> => {
  const { ticketId } = req.params;
  const { body, quotedMsg }: MessageData = req.body;
  const medias = req.files as Express.Multer.File[];
  const { companyId } = req.user;
  const userId = Number(req.user.id) || null;

  await AuthorizeTicketContextService(ticketId, {
    userId: req.user.id,
    companyId
  });
  // Zap Komunick: a send of files that arrives without any file is refused
  // instead of answered with success
  if (isEmptyUpload(medias, body)) {
    throw new AppError("ERR_NO_MEDIA_RECEIVED", 400);
  }
  const authorizedQuote = quotedMsg
    ? await AuthorizeMessageContextService(
        quotedMsg.id,
        { userId: req.user.id, companyId },
        ticketId,
        quotedMsg.ticketId
      )
    : undefined;
  const ticket = await ShowTicketService(ticketId, companyId);
  const { channel } = ticket;
  if (channel === "whatsapp") {
    // Zap Komunick: answering a ticket without connection uses the default
    // one (reading it no longer does, RF-029)
    await BindDefaultWhatsapp(ticket);
    await SetTicketMessagesAsRead(ticket);
    if (!ticket.isGroup) {
      const contact = await ShowContactService(ticket.contactId, companyId);
      if (!contact.number.includes("@") && !contact.whatsappLidMap) {
        await verifyContact(
          { id: `${contact.number}@s.whatsapp.net`, name: contact.name },
          getWbot(ticket.whatsappId),
          companyId
        );
        await ticket.reload();
      }
    }
  }

  if (medias?.length) {
    // Zap Komunick: in the order chosen, one at a time (it was all at once)
    await sendUploadsInOrder(medias, async media => {
      if (channel === "whatsapp") await SendWhatsAppMedia({ media, ticket });
    });
  } else if (channel === "whatsapp") {
    await SendWhatsAppMessage({
      body,
      ticket,
      userId,
      quotedMsg: authorizedQuote,
      forceSignature: await isMessageSignatureRequired(companyId)
    });
  }

  return res.send();
};

export const react = async (req: Request, res: Response): Promise<Response> => {
  const { messageId } = req.params;
  const { companyId } = req.user;
  const { ticketId, emoji } = req.body;

  await AuthorizeMessageContextService(messageId, {
    userId: req.user.id,
    companyId
  });
  const message = await Message.findOne({
    where: {
      id: messageId,
      ticketId,
      companyId
    }
  });

  if (!message) {
    throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
  }
  assertNotImportedMessage(message);

  const ticket = await ShowTicketService(ticketId, companyId);
  await BindDefaultWhatsapp(ticket);
  const wbot = getWbot(ticket.whatsappId);

  if (!wbot) {
    throw new AppError("ERR_WHATSAPP_NOT_FOUND", 500);
  }

  const msg = JSON.parse(message.dataJson);

  const sentMessage = await wbot.sendMessage(getJidOf(ticket), {
    react: {
      text: emoji,
      key: msg.key
    }
  });

  if (!sentMessage) {
    throw new AppError("ERR_WHATSAPP_MESSAGE_NOT_SENT", 500);
  }

  await verifyMessage(sentMessage, ticket, ticket.contact);
  return res.send();
};

export const edit = async (req: Request, res: Response): Promise<Response> => {
  const { messageId } = req.params;
  const { companyId } = req.user;
  const userId = Number(req.user.id) || null;
  const { body }: MessageData = req.body;

  await AuthorizeMessageContextService(messageId, {
    userId: req.user.id,
    companyId
  });
  const { ticketId, message } = await EditWhatsAppMessage({
    messageId,
    companyId,
    userId,
    body
  });

  const io = getIO();
  await emitTicketContext(
    io,
    ticketId,
    `company-${companyId}-appMessage`,
    {
      action: "update",
      message
    },
    [ticketId.toString()]
  );

  return res.send();
};

export const remove = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { messageId } = req.params;
  const { companyId } = req.user;

  await AuthorizeMessageContextService(messageId, {
    userId: req.user.id,
    companyId
  });
  const message = await DeleteWhatsAppMessage(messageId);

  const io = getIO();
  await emitTicketContext(
    io,
    message.ticketId,
    `company-${companyId}-appMessage`,
    {
      action: "update",
      message
    },
    [message.ticketId.toString()]
  );

  return res.send();
};

export const forward = async (
  req: Request,
  res: Response
): Promise<Response> => {
  const { contactId, ticketId, messageId, queueId }: ForwardData = req.body;
  const { companyId } = req.user;

  await AuthorizeMessageContextService(messageId, {
    userId: req.user.id,
    companyId
  });
  const user = await User.findByPk(req.user.id, {
    include: [{ model: Queue, as: "queues" }]
  });

  if (
    user.profile !== "admin" &&
    queueId &&
    !user.queues.find(q => q.id === queueId)
  ) {
    throw new AppError("ERR_FORBIDDEN", 403);
  }

  const message = await Message.findOne({
    where: {
      id: messageId,
      ticketId,
      companyId
    },
    include: [
      {
        model: Ticket,
        as: "ticket",
        include: [
          {
            model: Whatsapp,
            as: "whatsapp"
          }
        ]
      },
      "contact"
    ]
  });

  if (!message) {
    throw new AppError("ERR_MESSAGE_NOT_FOUND", 404);
  }

  const contact = await Contact.findByPk(contactId);

  if (!contact) {
    throw new AppError("ERR_CONTACT_NOT_FOUND", 404);
  }

  const queue = queueId && (await Queue.findByPk(queueId));

  if (queueId && !queue) {
    throw new AppError("ERR_QUEUE_NOT_FOUND", 404);
  }

  if (
    message.companyId !== companyId ||
    contact.companyId !== companyId ||
    (queue && queue.companyId !== companyId)
  ) {
    throw new AppError("ERR_ACCESS_DENIED", 403);
  }

  await ForwardMessageService(user, message, contact, queue);

  return res.send();
};

export const send = async (req: Request, res: Response): Promise<Response> => {
  const { whatsappId } = req.params;
  const messageData: MessageData = req.body;
  const medias = req.files as Express.Multer.File[];

  if (messageData.number === undefined) {
    throw new AppError("ERR_SYNTAX", 400);
  }
  const whatsapp = await Whatsapp.findByPk(whatsappId);

  if (!whatsapp) {
    throw new AppError("ERR_WHATSAPP_NOT_FOUND", 404);
  }

  try {
    let { number } = messageData;
    const { body, linkPreview } = messageData;
    const saveOnTicket = !!messageData.saveOnTicket;

    if (!number.includes("@")) {
      const numberToTest = messageData.number;

      const { companyId } = whatsapp;

      const CheckValidNumber = await CheckContactNumber(
        numberToTest,
        companyId,
        whatsapp
      );
      number = CheckValidNumber.jid.replace(/\D/g, "");
    }

    if (medias) {
      await Promise.all(
        medias.map(async (media: Express.Multer.File) => {
          await req.app.get("queues").messageQueue.add(
            "SendMessage",
            {
              whatsappId,
              data: {
                number,
                body: media.originalname,
                mediaPath: media.path,
                saveOnTicket
              }
            },
            { removeOnComplete: true, removeOnFail: 100, attempts: 3 }
          );
        })
      );
    } else {
      req.app.get("queues").messageQueue.add(
        "SendMessage",
        {
          whatsappId,
          data: {
            number,
            body,
            linkPreview,
            saveOnTicket
          }
        },

        { removeOnComplete: true, removeOnFail: 100, attempts: 3 }
      );
    }

    return res.send({ mensagem: "Message added to queue" });
  } catch (err) {
    const error = { errType: typeof err, serialized: JSON.stringify(err), err };
    if (err?.message) {
      console.error(error, `MessageController.send: ${err.message}`);
    } else {
      logger.error(
        error,
        "MessageController.send: Failed to put message on queue"
      );
    }
    throw new AppError("ERR_INTERNAL", 500);
  }
};
