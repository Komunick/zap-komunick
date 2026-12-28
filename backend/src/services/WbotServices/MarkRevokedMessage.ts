import { getIO } from "../../libs/socket";
import Message from "../../models/Message";
import Ticket from "../../models/Ticket";
import { emitTicketContext } from "../SocketServices/TicketContextSocketService";

// Zap Komunick: a message deleted for everyone on the phone, in a conversation
// that has no active ticket (chamado CH-000010). The listener looks only for
// an active ticket when a deletion arrives, so for a finished conversation the
// notice was dropped and the message stayed on the screen as if it existed.
//
// The deletion reaches only messages of that same conversation: same company,
// same connection, same contact, and written by whoever deleted them.

type RevokedMessage = {
  messageId: string | null | undefined;
  companyId: number;
  whatsappId: number;
  contactId: number;
  fromMe: boolean;
};

const markRevokedMessage = async ({
  messageId,
  companyId,
  whatsappId,
  contactId,
  fromMe
}: RevokedMessage): Promise<number> => {
  if (!messageId) return 0;

  const messages = await Message.findAll({
    where: { id: messageId, companyId, fromMe, isDeleted: false },
    include: [
      {
        model: Ticket,
        as: "ticket",
        required: true,
        where: { companyId, whatsappId, contactId },
        include: ["contact"]
      }
    ]
  });

  await Promise.all(
    messages.map(async message => {
      await message.update({ isDeleted: true });
      // the same event the deletion made in the system sends: whoever has the
      // conversation open sees it change, and nobody is notified
      await emitTicketContext(
        getIO(),
        message.ticketId,
        `company-${companyId}-appMessage`,
        { action: "update", message },
        [message.ticketId.toString()]
      );
    })
  );

  return messages.length;
};

export default markRevokedMessage;
