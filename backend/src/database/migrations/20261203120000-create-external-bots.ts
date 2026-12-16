import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: external robot of a connection (docs/PRD.md, RF-037). The
// robot settings live in a table of their own so the connection payloads that
// go to the screens never carry the robot key. Tickets and messages get a flag
// for "with the robot" and "sent by the robot".
export default {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.createTable(
        "ExternalBots",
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
          url: { type: DataTypes.TEXT, allowNull: true },
          keyHash: {
            type: DataTypes.STRING(64),
            allowNull: true,
            unique: true
          },
          keyEncrypted: { type: DataTypes.TEXT, allowNull: true },
          createdAt: { type: DataTypes.DATE, allowNull: false },
          updatedAt: { type: DataTypes.DATE, allowNull: false }
        },
        { transaction }
      );
      await queryInterface.addColumn(
        "Tickets",
        "externalBot",
        { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        { transaction }
      );
      await queryInterface.addColumn(
        "Messages",
        "externalBot",
        { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        { transaction }
      );
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.removeColumn("Messages", "externalBot", {
        transaction
      });
      await queryInterface.removeColumn("Tickets", "externalBot", {
        transaction
      });
      await queryInterface.dropTable("ExternalBots", { transaction });
    });
  }
};
