import {
  isWaitingInGeneralTriage,
  loadGeneralTriageScope
} from "./GeneralTriage";
import { WASocket, proto } from "libzapitu-rf";
import { Op, WhereOptions } from "sequelize";
import { getIO } from "../libs/socket";
import Message from "../models/Message";
import Ticket from "../models/Ticket";
import { logger } from "../utils/logger";
import GetTicketWbot from "./GetTicketWbot";

// Zap Komunick: the read receipt goes out on its own. A connection that is
// waiting for the QR code or reconnecting takes almost a minute to give up, and
// accepting a ticket waited for it inside the lock shared by every ticket.
const sendReadReceipts = async (
  wbot: WASocket,
  batches: proto.IMessageKey[][]
): Promise<void> => {
  try {
    // One batch at a time, newest first, stopping at the first failure
    for (let i = 0; i < batches.length; i += 1) {
      await wbot.readMessages(batches[i]);
    }
  } catch (err) {
    logger.error(
      { error: err as Error },
      `Could not mark messages as read. Err: ${err?.message}`
    );
  }
};

const SetTicketMessagesAsRead = async (ticket: Ticket): Promise<void> => {
  let hadUnread = ticket.unreadMessages > 0;
  await ticket.update({ unreadMessages: 0 }, { silent: true });

  try {
    // Zap Komunick: a ticket without channel (history imported from the
    // previous system, RF-029) has nothing to mark on WhatsApp, and
    // GetTicketWbot would save the default connection on it
    const wbot = ticket.whatsappId ? await GetTicketWbot(ticket) : null;

    if (wbot) {
      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const batchSize = 250;
      let hasMore = true;
      let lastCreatedAt: Date = null;
      let isFirstBatch = true;
      const batches: proto.IMessageKey[][] = [];

      while (hasMore) {
        const whereClause: WhereOptions<Message> = {
          ticketId: ticket.id,
          fromMe: false,
          read: false
        };
        if (lastCreatedAt) {
          whereClause[Op.and] = [
            { createdAt: { [Op.lt]: lastCreatedAt } },
            { createdAt: { [Op.gte]: oneWeekAgo } }
          ];
        }

        const messages = await Message.findAll({
          attributes: ["id", "dataJson", "createdAt"],
          where: whereClause,
          order: [
            ["createdAt", "DESC"],
            ["id", "DESC"]
          ],
          limit: batchSize
        });

        if (messages.length === 0) break;

        if (isFirstBatch) {
          hadUnread = true;
          const lastMessage: proto.IWebMessageInfo = JSON.parse(
            messages[0].dataJson
          );
          if (lastMessage?.key?.remoteJid && !lastMessage.key.fromMe) {
            (wbot as WASocket)
              .chatModify(
                { markRead: true, lastMessages: [lastMessage] },
                lastMessage.key.remoteJid
              )
              .catch(err => {
                if (err.output?.statusCode === 404) return;
                logger.error(
                  { error: err as Error },
                  `Could not modify chat. Err: ${err?.message}`
                );
              });
          }
          isFirstBatch = false;
        }

        const messageKeys = messages
          .map(m => {
            const message: proto.IWebMessageInfo = JSON.parse(m.dataJson);
            return message.key;
          })
          .filter(key => key !== undefined);

        logger.debug(
          { messageKeys, ticketId: ticket.id },
          `Marking ${messageKeys.length} messages of ticket ${ticket.id} as read`
        );

        batches.push(messageKeys);

        const lastMsg = messages[messages.length - 1];
        lastCreatedAt = lastMsg.createdAt;
        hasMore = messages.length === batchSize;
      }

      sendReadReceipts(wbot as WASocket, batches);
    }

    await Message.update(
      { read: true },
      {
        where: {
          ticketId: ticket.id,
          read: false
        }
      }
    );
  } catch (err) {
    logger.error(
      { error: err as Error },
      `Could not mark messages as read. Err: ${err?.message}`
    );
  }

  if (!hadUnread) return;
  const { companyId, id, queueId, status } = ticket;
  const rooms = [id.toString(), `company-${companyId}-${status}`];
  if (queueId != null) {
    rooms.push(`queue-${queueId}-${status}`, `queue-${queueId}-notification`);
  } else if (ticket.generalTriageStartedAt) {
    // Zap Komunick (RF-033): a ticket waiting for a sector is on the lists of
    // the general queue, so its unread count is cleared there too.
    try {
      const scope = await loadGeneralTriageScope(companyId);
      if (scope && isWaitingInGeneralTriage(ticket, scope)) {
        rooms.push(
          `queue-${scope.queueId}-${status}`,
          `queue-${scope.queueId}-notification`
        );
      }
    } catch {
      /* The count corrects itself on the next reload of the list. */
    }
  }
  getIO().to(rooms).emit(`company-${companyId}-ticket`, {
    action: "updateUnread",
    ticketId: id
  });
};

export default SetTicketMessagesAsRead;
