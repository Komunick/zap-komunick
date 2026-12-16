import {
  Table,
  Column,
  CreatedAt,
  UpdatedAt,
  Model,
  PrimaryKey,
  ForeignKey,
  BelongsTo,
  AutoIncrement
} from "sequelize-typescript";

import Company from "./Company";
import User from "./User";
import Ticket from "./Ticket";
import Whatsapp from "./Whatsapp";
import CloseReason from "./CloseReason";

@Table({
  tableName: "TicketTraking"
})
class TicketTraking extends Model {
  @PrimaryKey
  @AutoIncrement
  @Column
  id: number;

  @ForeignKey(() => Ticket)
  @Column
  ticketId: number;

  @BelongsTo(() => Ticket)
  ticket: Ticket;

  @ForeignKey(() => Company)
  @Column
  companyId: number;

  @BelongsTo(() => Company)
  company: Company;

  @ForeignKey(() => Whatsapp)
  @Column
  whatsappId: number;

  @BelongsTo(() => Whatsapp)
  whatsapp: Whatsapp;

  @ForeignKey(() => User)
  @Column
  userId: number;

  @Column
  rated: boolean;

  @Column
  expired: boolean;

  @BelongsTo(() => User)
  user: User;

  @CreatedAt
  createdAt: Date;

  @UpdatedAt
  updatedAt: Date;

  @Column
  chatbotendAt: Date;

  @Column
  startedAt: Date;

  @Column
  queuedAt: Date;

  @Column
  finishedAt: Date;

  @Column
  ratingAt: Date;

  // The first observed client request and confirmed manual reply in this cycle.
  @Column
  firstInboundAt: Date;

  @Column
  firstHumanResponseAt: Date;

  @Column
  waitTime: number;

  @Column
  serviceTime: number;

  // Zap Komunick: reason chosen when the cycle was closed
  @ForeignKey(() => CloseReason)
  @Column
  closeReasonId: number;

  @BelongsTo(() => CloseReason)
  closeReason: CloseReason;

  @Column
  closeReasonNote: string;
}

export default TicketTraking;
