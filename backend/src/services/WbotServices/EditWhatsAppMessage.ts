import { getContentType, normalizeMessageContent } from "libzapitu-rf";
import AppError from "../../errors/AppError";
import GetTicketWbot from "../../helpers/GetTicketWbot";
import { assertNotImportedMessage } from "../../helpers/ImportedMessage";
import assertTicketCanSend from "../../helpers/AssertTicketCanSend";
import Message from "../../models/Message";
import OldMessage from "../../models/OldMessage";
import Ticket from "../../models/Ticket";

import formatBody from "../../helpers/Mustache";
import {
  formatSignedMessage,
  isMessageSignatureRequired
} from "../../helpers/MessageSignature";
import User from "../../models/User";
import { getIO } from "../../libs/socket";
import Contact from "../../models/Contact";
import { emitTicketContext } from "../SocketServices/TicketContextSocketService";

interface Request {
  messageId: string;
  companyId: number;
  userId?: number;
  body: string;
}

const EditWhatsAppMessage = async ({
  messageId,
  companyId,
  userId,
  body
}: Request): Promise<{ ticketId: number; message: Message }> => {
  const message = await Message.findOne({
    where: {
      id: messageId,
      companyId
    },
    include: [
      {
        model: Ticket,
        as: "ticket",
        include: [
          {
            model: Contact,
            as: "contact",
            include: ["tags", "extraInfo"]
          },
          "queue",
          "whatsapp",
          "user",
          "tags"
        ]
      }
    ]
  });

  const user = userId && (await User.findByPk(userId));

  if (!message) {
    throw new AppError("No message found with this ID.");
  }

  assertNotImportedMessage(message);

  const { ticket } = message;
  assertTicketCanSend(ticket);

  const wbot = await GetTicketWbot(ticket);

  const msg = JSON.parse(message.dataJson);
  const contentType = getContentType(normalizeMessageContent(msg.message));
  const isText =
    contentType === "conversation" ||
    contentType === "extendedTextMessage" ||
    (!contentType && !message.mediaType);
  const forceSignature =
    message.fromMe &&
    ticket.channel === "whatsapp" &&
    isText &&
    (await isMessageSignatureRequired(companyId));
  const formattedBody = forceSignature
    ? formatSignedMessage(body, companyId, user, text =>
        formatBody(text, ticket, user)
      )
    : formatBody(body, ticket, user);

  try {
    await wbot.sendMessage(
      message.remoteJid,
      {
        text: formattedBody,
        edit: msg.key
      },
      {}
    );

    const oldMessage = {
      messageId,
      body: message.body,
      ticketId: message.ticketId
    };

    await OldMessage.upsert(oldMessage);

    await message.update({ body: formattedBody, isEdited: true });

    await ticket.update({ lastMessage: formattedBody });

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
      [
        ticket.id.toString(),
        `company-${companyId}-${ticket.status}`,
        `company-${companyId}-notification`,
        `queue-${ticket.queueId}-${ticket.status}`,
        `queue-${ticket.queueId}-notification`
      ]
    );

    const savedMessage = await Message.findOne({
      where: {
        id: messageId,
        companyId
      },
      include: [
        {
          model: Ticket,
          as: "ticket",
          include: ["contact"]
        },
        {
          model: Message,
          as: "quotedMsg",
          include: ["contact"],
          where: {
            companyId
          },
          required: false
        },
        {
          model: OldMessage,
          as: "oldMessages",
          where: {
            ticketId: message.ticketId
          },
          required: false
        }
      ]
    });

    return { ticketId: savedMessage.ticketId, message: savedMessage };
  } catch (err) {
    console.log(err);
    throw new AppError("ERR_EDITING_WAPP_MSG");
  }
};

export default EditWhatsAppMessage;
