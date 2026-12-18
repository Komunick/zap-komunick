import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: which tickets the external robot of a connection takes
// (KOM-539). The robots that already exist keep taking only the new tickets.
export default {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.addColumn("ExternalBots", "scope", {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "new"
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.removeColumn("ExternalBots", "scope");
  }
};
