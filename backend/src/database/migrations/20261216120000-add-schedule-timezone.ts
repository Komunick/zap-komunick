import { DataTypes, QueryInterface } from "sequelize";

module.exports = {
  up: (queryInterface: QueryInterface) =>
    queryInterface.addColumn("Schedules", "timezone", {
      type: DataTypes.STRING,
      allowNull: true
    }),
  down: (queryInterface: QueryInterface) =>
    queryInterface.removeColumn("Schedules", "timezone")
};
