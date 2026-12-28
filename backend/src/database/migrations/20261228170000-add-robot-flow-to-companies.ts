import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: flow of the external robot built by the company in the
// "Robô" page (KOM-631; docs/specs/fluxo-do-robo.md). Empty for every company
// that exists: the robot keeps the flow it has until someone saves one.
module.exports = {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.addColumn("Companies", "robotFlow", {
      type: DataTypes.JSONB,
      allowNull: true
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.removeColumn("Companies", "robotFlow");
  }
};
