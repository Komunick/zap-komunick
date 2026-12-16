import {
  OfficialStatus,
  officialAckApplies,
  officialStatusAck
} from "../../helpers/WhatsappOfficialRules";
import { getIO } from "../../libs/socket";
import { registerSession, removeWbot, Session } from "../../libs/wbot";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import Whatsapp from "../../models/Whatsapp";
import WhatsappOfficialAccount from "../../models/WhatsappOfficialAccount";
import { logger } from "../../utils/logger";
import { emitTicketContext } from "../SocketServices/TicketContextSocketService";
import { sendWhatsappUpdate } from "../WhatsappService/SocketSendWhatsappUpdate";
import { createOfficialSession } from "./OfficialSession";

// Zap Komunick: life of an official channel (docs/PRD.md, RF-036). There is
// no QR code and no socket: the channel is "connected" while its Meta
// account is configured and the token opens.

const setStatus = async (whatsapp: Whatsapp, status: string) => {
  await whatsapp.update({ status, qrcode: "", retries: 0 });
  sendWhatsappUpdate(whatsapp);
};

export const startOfficialSession = async (
  whatsapp: Whatsapp
): Promise<Session | null> => {
  await removeWbot(whatsapp.id, false);
  const account = await WhatsappOfficialAccount.findOne({
    where: { whatsappId: whatsapp.id, companyId: whatsapp.companyId }
  });
  if (!account) {
    await setStatus(whatsapp, "DISCONNECTED");
    return null;
  }
  let session: Session;
  try {
    session = createOfficialSession(whatsapp, account);
  } catch (err) {
    // without CREDENTIALS_MASTER_KEY (or with another one) the token does
    // not open: the channel shows as disconnected
    logger.error(
      { whatsappId: whatsapp.id, message: (err as Error)?.message },
      "Official channel: could not open the token"
    );
    await setStatus(whatsapp, "DISCONNECTED");
    return null;
  }
  registerSession(session);
  await setStatus(whatsapp, "CONNECTED");
  return session;
};

/** Delivery status from Meta: the same ack as the Baileys messages. */
export const applyOfficialStatus = async (
  whatsappId: number,
  status: OfficialStatus
): Promise<void> => {
  const update = officialStatusAck(status);
  if (!update) return;
  const message = await Message.findOne({
    where: { id: status.id },
    include: [
      "contact",
      { model: Message, as: "quotedMsg", include: ["contact"] },
      { model: Ticket, where: { whatsappId }, required: true }
    ]
  });
  if (!message) return;
  if (!officialAckApplies(message.ack, update.ack)) return;
  await message.update(
    update.error
      ? { ack: update.ack, error: update.error }
      : { ack: update.ack }
  );
  if (update.error) {
    logger.warn(
      { whatsappId, code: update.error.code },
      "Official channel: Meta did not deliver a message"
    );
  }
  await emitTicketContext(
    getIO(),
    message.ticketId,
    `company-${message.companyId}-appMessage`,
    { action: "update", message },
    [message.ticketId.toString()]
  );
};
