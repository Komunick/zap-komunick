import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: an attendant handed an accepted ticket to the external robot
// (KOM-540). The robot then answers it even with a sector and an attendant.
export default {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.addColumn("Tickets", "externalBotHandover", {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.removeColumn("Tickets", "externalBotHandover");
  }
};
