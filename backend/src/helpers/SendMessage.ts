import { AnyMessageContent, proto, WAUrlInfo } from "libzapitu-rf";
import fs from "fs";
import mime from "mime-types";
import path from "path";
import Whatsapp from "../models/Whatsapp";
import GetWhatsappWbot from "./GetWhatsappWbot";
import { getMessageFileOptions } from "../services/WbotServices/SendWhatsAppMedia";
import { handleMessage } from "../services/WbotServices/wbotMessageListener";
import Message from "../models/Message";
import CheckSettings from "./CheckSettings";
import saveMediaToFile from "./saveMediaFile";
import OutOfTicketMessage from "../models/OutOfTicketMessages";
import { getJidOf } from "../services/WbotServices/getJidOf";

export type MessageData = {
  number: string;
  body: string;
  mediaPath?: string;
  mediaName?: string;
  internal?: boolean;
  ptt?: boolean;
  quickMessageMediaId?: number;
  saveOnTicket?: boolean | number;
  fromMe?: boolean;
  read?: boolean;
  quotedMsg?: Message;
  linkPreview?: WAUrlInfo | boolean;
};

export type DeliveryStage = "sending" | "partial" | "accepted";
export type DeliveryObserver = (stage: DeliveryStage) => Promise<void>;

export const SendMessage = async (
  whatsapp: Whatsapp,
  messageData: MessageData,
  delivery?: DeliveryObserver
): Promise<proto.WebMessageInfo> => {
  const wbot = await GetWhatsappWbot(whatsapp);
  const number = messageData.number.toString();
  const sanitizedAddress = number.includes("@")
    ? number
    : number.replace(/\D/g, "");
  const chatId = getJidOf(sanitizedAddress);

  const dispatch = async (options: AnyMessageContent, more = false) => {
    await delivery?.("sending");
    const message: proto.WebMessageInfo = await wbot.sendMessage(
      chatId,
      options
    );
    if (!message?.key?.id) throw new Error("ERR_SENDING_WAPP_MSG");
    // A later error recording the history cannot undo provider acceptance.
    await delivery?.(more ? "partial" : "accepted");
    if (messageData.saveOnTicket) {
      const { saveOnTicket } = messageData;
      const queueId =
        typeof saveOnTicket === "number" &&
        Number.isSafeInteger(saveOnTicket) &&
        saveOnTicket > 0
          ? saveOnTicket
          : undefined;
      await handleMessage(message, wbot, whatsapp.companyId, queueId);
    } else {
      wbot.cacheMessage(message);
      await OutOfTicketMessage.create({
        id: message.key.id,
        dataJson: JSON.stringify(message),
        whatsappId: whatsapp.id
      });
    }

    return message;
  };

  const body = `${messageData.body}`;

  if (messageData.mediaPath) {
    // get filesize
    const filesize = fs.statSync(messageData.mediaPath).size;
    const fileLimit = parseInt(await CheckSettings("uploadLimit", "15"), 10);

    const filename =
      messageData.mediaName || path.basename(messageData.mediaPath);

    if (filesize > fileLimit * 1024 * 1024) {
      let fileUrl = encodeURI(
        await saveMediaToFile(
          {
            data: fs.readFileSync(messageData.mediaPath),
            mimetype: mime.lookup(filename) || "application/octet-stream",
            filename
          },
          { destination: whatsapp.companyId }
        )
      );
      if (!fileUrl.startsWith("http")) {
        fileUrl = `${process.env.BACKEND_URL}/public/${fileUrl}`;
      }
      return dispatch({
        text: `${body}\n\n📎 *${filename}*\n\n🔗 ${fileUrl}`
      });
    }
    const options = await getMessageFileOptions(
      filename,
      messageData.mediaPath
    );
    if (!options) throw new Error("ERR_INVALID_SCHEDULE_MEDIA");
    // WhatsApp audio cannot carry a caption. Never retry the audio merely
    // because its companion text failed.
    if ("audio" in options) {
      if (!body) return dispatch(options);
      await dispatch(options, true);
      return dispatch({ text: body });
    }
    return dispatch({ ...options, caption: body });
  }
  return dispatch({
    text: body,
    linkPreview:
      messageData.linkPreview === true
        ? undefined
        : messageData.linkPreview || null
  });
};
