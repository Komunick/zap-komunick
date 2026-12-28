import {
  Table,
  Column,
  CreatedAt,
  UpdatedAt,
  Model,
  PrimaryKey,
  AutoIncrement,
  AllowNull,
  DataType,
  Default,
  ForeignKey,
  BelongsTo
} from "sequelize-typescript";
import Company from "./Company";
import Whatsapp from "./Whatsapp";

// Zap Komunick: external robot of a connection (docs/PRD.md, RF-037). Never
// send this model to a screen: keyHash finds the connection of a robot call
// and keyEncrypted signs what goes to the robot (helpers/ExternalBotRules).
@Table({ tableName: "ExternalBots" })
class ExternalBot extends Model<ExternalBot> {
  @PrimaryKey
  @AutoIncrement
  @Column
  id: number;

  @ForeignKey(() => Company)
  @AllowNull(false)
  @Column
  companyId: number;

  @BelongsTo(() => Company)
  company: Company;

  @ForeignKey(() => Whatsapp)
  @AllowNull(false)
  @Column
  whatsappId: number;

  @BelongsTo(() => Whatsapp)
  whatsapp: Whatsapp;

  @Column(DataType.TEXT)
  url: string | null;

  @Column(DataType.STRING(64))
  keyHash: string | null;

  @Column(DataType.TEXT)
  keyEncrypted: string | null;

  /** which tickets the robot takes: "new", "waiting" or "all" (KOM-539, KOM-622) */
  @AllowNull(false)
  @Default("new")
  @Column(DataType.STRING(16))
  scope: string;

  @CreatedAt
  createdAt: Date;

  @UpdatedAt
  updatedAt: Date;
}

export default ExternalBot;
