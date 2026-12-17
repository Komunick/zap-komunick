import {
  Table,
  Column,
  CreatedAt,
  Model,
  PrimaryKey,
  ForeignKey
} from "sequelize-typescript";
import Announcement from "./Announcement";
import User from "./User";

// Zap Komunick: who already read an announcement shown as a pop-up
// (docs/PRD.md, RF-042). One row per person and announcement.
@Table({ updatedAt: false })
class AnnouncementRead extends Model<AnnouncementRead> {
  @PrimaryKey
  @ForeignKey(() => Announcement)
  @Column
  announcementId: number;

  @PrimaryKey
  @ForeignKey(() => User)
  @Column
  userId: number;

  @CreatedAt
  createdAt: Date;
}

export default AnnouncementRead;
