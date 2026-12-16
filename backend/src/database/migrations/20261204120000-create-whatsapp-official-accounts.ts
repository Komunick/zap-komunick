import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: WhatsApp channel through the official Meta API (docs/PRD.md,
// RF-036). The connection gets a flag for the kind of channel; the Meta ids
// and the encrypted token live in a table of their own, so the connection
// payloads that go to the screens never carry the token.
export default {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.addColumn(
        "Whatsapps",
        "official",
        { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        { transaction }
      );
      await queryInterface.createTable(
        "WhatsappOfficialAccounts",
        {
          id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true,
            allowNull: false
          },
          companyId: {
            type: DataTypes.INTEGER,
            references: { model: "Companies", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE",
            allowNull: false
          },
          whatsappId: {
            type: DataTypes.INTEGER,
            references: { model: "Whatsapps", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE",
            allowNull: false,
            unique: true
          },
          phoneNumberId: {
            type: DataTypes.STRING(32),
            allowNull: false,
            unique: true
          },
          wabaId: { type: DataTypes.STRING(32), allowNull: false },
          tokenEncrypted: { type: DataTypes.TEXT, allowNull: false },
          displayPhoneNumber: { type: DataTypes.STRING(32), allowNull: true },
          verifiedName: { type: DataTypes.STRING(255), allowNull: true },
          createdAt: { type: DataTypes.DATE, allowNull: false },
          updatedAt: { type: DataTypes.DATE, allowNull: false }
        },
        { transaction }
      );
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.dropTable("WhatsappOfficialAccounts", {
        transaction
      });
      await queryInterface.removeColumn("Whatsapps", "official", {
        transaction
      });
    });
  }
};
