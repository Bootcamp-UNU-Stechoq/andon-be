module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn('products', 'sku', { type: Sequelize.STRING(64) }, { transaction });
      await queryInterface.sequelize.query("UPDATE products SET sku = 'LEGACY-' || UPPER(id::text)", { transaction });
      await queryInterface.changeColumn('products', 'sku', {
        type: Sequelize.STRING(64),
        allowNull: false,
        unique: true,
      }, { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('products', 'sku');
  },
};
