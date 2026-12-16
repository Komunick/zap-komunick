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
  ForeignKey,
  BelongsTo
} from "sequelize-typescript";
import Company from "./Company";
import Whatsapp from "./Whatsapp";

// Zap Komunick: Meta account of a WhatsApp channel through the official API
// (docs/PRD.md, RF-036). Never send this model to a screen: tokenEncrypted
// is the access token, encrypted by the CredentialCipher.
@Table({ tableName: "WhatsappOfficialAccounts" })
class WhatsappOfficialAccount extends Model<WhatsappOfficialAccount> {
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

  @AllowNull(false)
  @Column(DataType.STRING(32))
  phoneNumberId: string;

  @AllowNull(false)
  @Column(DataType.STRING(32))
  wabaId: string;

  @AllowNull(false)
  @Column(DataType.TEXT)
  tokenEncrypted: string;

  @Column(DataType.STRING(32))
  displayPhoneNumber: string | null;

  @Column(DataType.STRING(255))
  verifiedName: string | null;

  @CreatedAt
  createdAt: Date;

  @UpdatedAt
  updatedAt: Date;
}

export default WhatsappOfficialAccount;
