import { Op } from "sequelize";
import AppError from "../../errors/AppError";
import Announcement from "../../models/Announcement";
import AnnouncementRead from "../../models/AnnouncementRead";
import User from "../../models/User";

// Zap Komunick: announcements shown as a pop-up (docs/PRD.md, RF-042).

// What this person still has to read, oldest first. Whoever joined after an
// announcement was published does not receive it.
export const listPendingPopups = async (
  userId: number
): Promise<Announcement[]> => {
  const user = await User.findByPk(userId, { attributes: ["id", "createdAt"] });
  if (!user) {
    throw new AppError("ERR_NO_USER_FOUND", 404);
  }

  const reads = await AnnouncementRead.findAll({
    where: { userId },
    attributes: ["announcementId"]
  });

  return Announcement.findAll({
    where: {
      popup: true,
      status: true,
      createdAt: { [Op.gte]: user.createdAt },
      id: { [Op.notIn]: reads.map(read => read.announcementId) }
    },
    attributes: ["id", "title", "text", "mediaPath", "mediaName", "createdAt"],
    order: [
      ["createdAt", "ASC"],
      ["id", "ASC"]
    ]
  });
};

// Reading it again (another tab, another computer) changes nothing.
export const markPopupRead = async (
  announcementId: number,
  userId: number
): Promise<void> => {
  const announcement = Number.isSafeInteger(announcementId)
    ? await Announcement.findByPk(announcementId, { attributes: ["id"] })
    : null;
  if (!announcement) {
    throw new AppError("ERR_NO_ANNOUNCEMENT_FOUND", 404);
  }

  await AnnouncementRead.bulkCreate([{ announcementId, userId }], {
    ignoreDuplicates: true
  });
};
