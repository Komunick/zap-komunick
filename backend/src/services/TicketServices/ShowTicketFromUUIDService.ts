import Ticket from "../../models/Ticket";
import AppError from "../../errors/AppError";
import Contact from "../../models/Contact";
import User from "../../models/User";
import Queue from "../../models/Queue";
import Tag from "../../models/Tag";
import Whatsapp from "../../models/Whatsapp";

const ShowTicketUUIDService = async (
  uuid: string,
  companyId: number
): Promise<Ticket> => {
  const ticket = await Ticket.findOne({
    where: {
      uuid,
      companyId
    },
    include: [
      {
        model: Contact,
        as: "contact",
        where: { companyId },
        required: true,
        attributes: [
          "id",
          "name",
          "number",
          "email",
          "profilePicUrl",
          "profileHiresPictureUrl",
          "presence",
          "disableBot",
          "walletUserId"
        ],
        // Zap Komunick: the customer panel shows the wallet owner
        include: [
          { model: Tag, as: "tags", where: { companyId }, required: false },
          "extraInfo",
          {
            model: User,
            as: "walletUser",
            where: { companyId },
            required: false,
            attributes: ["id", "name"]
          }
        ]
      },
      {
        model: User,
        as: "user",
        where: { companyId },
        required: false,
        attributes: ["id", "name"]
      },
      {
        model: Queue,
        as: "queue",
        where: { companyId },
        required: false,
        attributes: ["id", "name", "color"]
      },
      {
        model: Whatsapp,
        as: "whatsapp",
        where: { companyId },
        required: false,
        // Zap Komunick: "official" closes the reply field after 24 hours
        // (RF-036)
        attributes: ["id", "name", "official"],
        include: ["wavoip"]
      },
      {
        model: Tag,
        as: "tags",
        where: { companyId },
        required: false,
        attributes: ["id", "name", "color"]
      }
    ]
  });

  if (!ticket) {
    throw new AppError("ERR_NO_TICKET_FOUND", 404);
  }

  return ticket;
};

export default ShowTicketUUIDService;
