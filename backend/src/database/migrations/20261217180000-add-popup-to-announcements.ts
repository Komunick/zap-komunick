import { DataTypes, QueryInterface } from "sequelize";

// Announcements shown as a pop-up (docs/PRD.md, RF-042). The ones that already
// exist stay only in the list: nobody is interrupted by an old text. The new
// table records who already read each one.
module.exports = {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.addColumn(
        "Announcements",
        "popup",
        { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        { transaction }
      );
      await queryInterface.createTable(
        "AnnouncementReads",
        {
          announcementId: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            allowNull: false,
            references: { model: "Announcements", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE"
          },
          userId: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            allowNull: false,
            references: { model: "Users", key: "id" },
            onUpdate: "CASCADE",
            onDelete: "CASCADE"
          },
          createdAt: { type: DataTypes.DATE, allowNull: false }
        },
        { transaction }
      );
      await queryInterface.addIndex("AnnouncementReads", ["userId"], {
        name: "announcement_reads_user_id",
        transaction
      });
    });
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.dropTable("AnnouncementReads", { transaction });
      await queryInterface.removeColumn("Announcements", "popup", {
        transaction
      });
    });
  }
};
