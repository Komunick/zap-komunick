import { DataTypes, QueryInterface } from "sequelize";

module.exports = {
  up: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.transaction(async transaction => {
      // A legacy failure is intentionally unknown: it may already have left.
      await queryInterface.addColumn(
        "Schedules",
        "deliveryStage",
        {
          type: DataTypes.STRING,
          allowNull: true
        },
        { transaction }
      );
      await queryInterface.addColumn(
        "Schedules",
        "recurrencePending",
        {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false
        },
        { transaction }
      );
      await queryInterface.addIndex("Schedules", ["status", "sendAt"], {
        name: "schedules_status_send_at",
        transaction
      });
      await queryInterface.addIndex("Schedules", ["id"], {
        name: "schedules_recurrence_pending",
        where: { recurrencePending: true },
        transaction
      });
    });
  },
  down: async (queryInterface: QueryInterface) => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.removeIndex(
        "Schedules",
        "schedules_recurrence_pending",
        { transaction }
      );
      await queryInterface.removeIndex(
        "Schedules",
        "schedules_status_send_at",
        { transaction }
      );
      await queryInterface.removeColumn("Schedules", "recurrencePending", {
        transaction
      });
      await queryInterface.removeColumn("Schedules", "deliveryStage", {
        transaction
      });
    });
  }
};
