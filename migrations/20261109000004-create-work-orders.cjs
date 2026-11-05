'use strict';

// Work order baru dibaca di P5 (untuk filter baris Operator). Membuat dan
// menyetujui work order dikerjakan di pertemuan berikutnya.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('work_orders', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      // Format PROD-YYYYMMDD-NNNN
      number: { type: Sequelize.STRING(30), allowNull: false, unique: true },
      // Tanggal produksi WIB, YYYY-MM-DD
      production_date: { type: Sequelize.DATEONLY, allowNull: false },
      machine_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'machines', key: 'id' },
        onDelete: 'RESTRICT',
      },
      item_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'items', key: 'id' },
        onDelete: 'RESTRICT',
      },
      plan_qty: { type: Sequelize.INTEGER, allowNull: false },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });
    await queryInterface.addIndex('work_orders', ['machine_id']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('work_orders');
  },
};
