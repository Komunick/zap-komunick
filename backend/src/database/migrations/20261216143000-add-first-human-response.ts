import { DataTypes, QueryInterface } from "sequelize";

// Legacy outgoing messages have no reliable human/automation marker.
// Do not infer first responses or SLA compliance from an acceptance.
export default {
  up: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.addColumn(
        "TicketTraking",
        "firstInboundAt",
        { type: DataTypes.DATE, allowNull: true },
        { transaction }
      );
      await queryInterface.addColumn(
        "TicketTraking",
        "firstHumanResponseAt",
        { type: DataTypes.DATE, allowNull: true },
        { transaction }
      );
    });
  },
  down: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.removeColumn(
        "TicketTraking",
        "firstHumanResponseAt",
        { transaction }
      );
      await queryInterface.removeColumn("TicketTraking", "firstInboundAt", {
        transaction
      });
    });
  }
};
