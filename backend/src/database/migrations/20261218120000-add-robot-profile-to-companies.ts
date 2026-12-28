import { DataTypes, QueryInterface } from "sequelize";

// Zap Komunick: niche and data of the company for the external robot
// (docs/PRD.md, RF-044; docs/specs/robo-por-nicho.md). Empty for every
// company that exists: the robot keeps its own profile until someone picks a
// niche.
module.exports = {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.addColumn("Companies", "robotProfile", {
      type: DataTypes.JSONB,
      allowNull: true
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.removeColumn("Companies", "robotProfile");
  }
};
