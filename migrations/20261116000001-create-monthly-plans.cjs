'use strict';

// P6: rencana bulanan yang diunggah dari Excel. Satu baris = target produksi
// satu mesin, satu item, satu tanggal, satu shift. Work order harian dibentuk
// dari baris-baris ini (POST /work-orders/generate).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable('monthly_plans', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        // YYYY-MM; satu kali simpan menimpa seluruh rencana bulan itu
        month: { type: Sequelize.CHAR(7), allowNull: false },
        // Tanggal produksi WIB, YYYY-MM-DD
        production_date: { type: Sequelize.DATEONLY, allowNull: false },
        machine_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'machines', key: 'id' }, onDelete: 'RESTRICT' },
        item_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'items', key: 'id' }, onDelete: 'RESTRICT' },
        shift_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'shifts', key: 'id' }, onDelete: 'RESTRICT' },
        planned_qty: { type: Sequelize.INTEGER, allowNull: false },
        planned_ct_sec: { type: Sequelize.DECIMAL(8, 2), allowNull: false },
        planned_dandori_min: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        created_by: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      }, { transaction });

      await queryInterface.addIndex('monthly_plans', ['month'], { transaction });
      // Satu mesin hanya punya satu rencana per tanggal per shift
      await queryInterface.addIndex('monthly_plans', ['production_date', 'machine_id', 'shift_id'], {
        unique: true, name: 'monthly_plans_date_machine_shift_unique', transaction,
      });
      await queryInterface.sequelize.query(`
        ALTER TABLE monthly_plans
          ADD CONSTRAINT monthly_plans_planned_qty_check CHECK (planned_qty > 0),
          ADD CONSTRAINT monthly_plans_planned_ct_sec_check CHECK (planned_ct_sec > 0),
          ADD CONSTRAINT monthly_plans_planned_dandori_min_check CHECK (planned_dandori_min >= 0),
          ADD CONSTRAINT monthly_plans_month_check CHECK (to_char(production_date, 'YYYY-MM') = month)
      `, { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('monthly_plans');
  },
};
