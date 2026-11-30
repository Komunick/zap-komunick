import { QueryInterface, DataTypes } from "sequelize";

// Zap Komunick: disabled user accounts (docs/PRD.md, RF-035). Null means the
// account is active; the date says since when it is disabled.
export default {
  up: async (queryInterface: QueryInterface) => {
    await queryInterface.addColumn("Users", "disabledAt", {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null
    });
  },

  down: async (queryInterface: QueryInterface) => {
    await queryInterface.removeColumn("Users", "disabledAt");
  }
};
