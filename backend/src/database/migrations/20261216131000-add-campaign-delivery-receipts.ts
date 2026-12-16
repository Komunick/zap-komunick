import { DataTypes, Op, QueryInterface } from "sequelize";
const ids = ["requestMessageId", "textMessageId", "mediaMessageId"];
const dates = [
  "textAcceptedAt",
  "mediaAcceptedAt",
  "textDeliveredAt",
  "mediaDeliveredAt",
  "failedAt"
];
const table = "CampaignShipping";
export default {
  async up(queryInterface: QueryInterface) {
    await queryInterface.sequelize.transaction(async transaction => {
      await Promise.all(
        [...ids, "failedPart", ...dates].map(async name => {
          await queryInterface.addColumn(
            table,
            name,
            {
              type: dates.includes(name) ? DataTypes.DATE : DataTypes.STRING,
              allowNull: true
            },
            { transaction }
          );
          if (ids.includes(name))
            await queryInterface.addIndex(table, [name], {
              name: "idx_cpsh_" + name,
              where: { [name]: { [Op.ne]: null } },
              transaction
            });
        })
      );
    });
  },
  async down(queryInterface: QueryInterface) {
    await queryInterface.sequelize.transaction(async transaction => {
      await Promise.all(
        [...ids, "failedPart", ...dates].map(name =>
          queryInterface.removeColumn(table, name, { transaction })
        )
      );
    });
  }
};
