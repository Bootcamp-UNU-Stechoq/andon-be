'use strict';

// P6: work order harian dengan alur persetujuan.
//   shift_id             WO harian dibuat per shift (boleh kosong untuk WO lama)
//   monthly_plan_id      asal baris rencana bulanan; SET NULL bila rencana diunggah ulang
//   planned_ct_sec       CT rencana WO (dari rencana bulanan, atau CT item)
//   planned_dandori_min  waktu dandori rencana
//   status_reason        alasan tolak/batal terakhir
// Riwayat perpindahan status disimpan di work_order_histories.
//
// Daftar status ditulis ulang di sini (bukan di-import dari src/) agar migrasi
// tetap sama walau daftar di kode berubah kelak.
const STATUSES = ['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'REJECTED', 'IN_PROGRESS', 'FINISHED', 'CANCELLED'];

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn('work_orders', 'shift_id', {
        type: Sequelize.INTEGER, references: { model: 'shifts', key: 'id' }, onDelete: 'RESTRICT',
      }, { transaction });
      await queryInterface.addColumn('work_orders', 'monthly_plan_id', {
        type: Sequelize.INTEGER, references: { model: 'monthly_plans', key: 'id' }, onDelete: 'SET NULL',
      }, { transaction });
      await queryInterface.addColumn('work_orders', 'planned_ct_sec', { type: Sequelize.DECIMAL(8, 2) }, { transaction });
      await queryInterface.addColumn('work_orders', 'planned_dandori_min', {
        type: Sequelize.INTEGER, allowNull: false, defaultValue: 0,
      }, { transaction });
      await queryInterface.addColumn('work_orders', 'status_reason', { type: Sequelize.TEXT }, { transaction });

      // WO lama: CT rencana diambil dari CT item
      await queryInterface.sequelize.query(`
        UPDATE work_orders wo SET planned_ct_sec = i.planned_ct_sec FROM items i WHERE i.id = wo.item_id
      `, { transaction });
      await queryInterface.changeColumn('work_orders', 'planned_ct_sec', {
        type: Sequelize.DECIMAL(8, 2), allowNull: false,
      }, { transaction });

      await queryInterface.sequelize.query(`
        ALTER TABLE work_orders
          ADD CONSTRAINT work_orders_status_check CHECK (status IN (${STATUSES.map((s) => `'${s}'`).join(', ')})),
          ADD CONSTRAINT work_orders_plan_qty_check CHECK (plan_qty > 0),
          ADD CONSTRAINT work_orders_planned_ct_sec_check CHECK (planned_ct_sec > 0),
          ADD CONSTRAINT work_orders_planned_dandori_min_check CHECK (planned_dandori_min >= 0)
      `, { transaction });
      await queryInterface.addIndex('work_orders', ['production_date'], { transaction });
      await queryInterface.addIndex('work_orders', ['status'], { transaction });

      await queryInterface.createTable('work_order_histories', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        work_order_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'work_orders', key: 'id' }, onDelete: 'CASCADE' },
        // CREATE, GENERATE, SUBMIT, APPROVE, REJECT, CANCEL, START, FINISH
        action: { type: Sequelize.STRING(20), allowNull: false },
        from_status: { type: Sequelize.STRING(20) },
        to_status: { type: Sequelize.STRING(20), allowNull: false },
        reason: { type: Sequelize.TEXT },
        user_id: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      }, { transaction });
      await queryInterface.addIndex('work_order_histories', ['work_order_id'], { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('work_order_histories', { transaction });
      await queryInterface.sequelize.query(`
        ALTER TABLE work_orders
          DROP CONSTRAINT IF EXISTS work_orders_status_check,
          DROP CONSTRAINT IF EXISTS work_orders_plan_qty_check,
          DROP CONSTRAINT IF EXISTS work_orders_planned_ct_sec_check,
          DROP CONSTRAINT IF EXISTS work_orders_planned_dandori_min_check
      `, { transaction });
      await queryInterface.removeIndex('work_orders', ['production_date'], { transaction });
      await queryInterface.removeIndex('work_orders', ['status'], { transaction });
      for (const column of ['status_reason', 'planned_dandori_min', 'planned_ct_sec', 'monthly_plan_id', 'shift_id']) {
        await queryInterface.removeColumn('work_orders', column, { transaction });
      }
    });
  },
};
