'use strict';

// P6: sesi shift (start shift sampai finish shift satu WO di satu mesin) dan
// siklus produksi (satu baris = satu Shoot dari Playground).
const STATES = ['IDLE', 'RUNNING', 'STOP', 'BREAK', 'SETUP'];

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable('shift_sessions', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        work_order_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'work_orders', key: 'id' }, onDelete: 'RESTRICT' },
        machine_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'machines', key: 'id' }, onDelete: 'RESTRICT' },
        operator_id: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        started_at: { type: Sequelize.DATE, allowNull: false },
        finished_at: { type: Sequelize.DATE },
        // Keadaan mesin saat ini; P7 menambah perpindahan STOP/BREAK/SETUP
        state: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'RUNNING' },
        state_since: { type: Sequelize.DATE, allowNull: false },
        // Jumlah Shoot tersimpan; selalu sama dengan COUNT(*) production_cycles sesi ini
        output: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        last_cycle_at: { type: Sequelize.DATE },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
        updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      }, { transaction });

      // Satu WO hanya dijalankan sekali
      await queryInterface.addIndex('shift_sessions', ['work_order_id'], {
        unique: true, name: 'shift_sessions_work_order_unique', transaction,
      });
      // Satu mesin hanya boleh punya satu sesi terbuka. Pengaman terakhir bila
      // dua start shift datang bersamaan (409 MACHINE_BUSY).
      await queryInterface.addIndex('shift_sessions', ['machine_id'], {
        unique: true, name: 'shift_sessions_one_open_per_machine', where: { finished_at: null }, transaction,
      });
      await queryInterface.sequelize.query(`
        ALTER TABLE shift_sessions
          ADD CONSTRAINT shift_sessions_state_check CHECK (state IN (${STATES.map((s) => `'${s}'`).join(', ')})),
          ADD CONSTRAINT shift_sessions_output_check CHECK (output >= 0)
      `, { transaction });

      await queryInterface.createTable('production_cycles', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        shift_session_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'shift_sessions', key: 'id' }, onDelete: 'CASCADE' },
        // Dibuat FE saat tombol ditekan; kiriman ulang dengan id sama tidak dicatat dua kali
        message_id: { type: Sequelize.UUID, allowNull: false, unique: true },
        // Waktu tombol ditekan (dari tablet), UTC
        occurred_at: { type: Sequelize.DATE, allowNull: false },
        received_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
        // Output sesi setelah Shoot ini; dikirim ulang apa adanya untuk kiriman ganda
        output_after: { type: Sequelize.INTEGER, allowNull: false },
        // Selisih dengan Shoot sebelumnya (detik); kosong untuk Shoot pertama
        ct_sec: { type: Sequelize.DECIMAL(10, 2) },
      }, { transaction });
      await queryInterface.addIndex('production_cycles', ['shift_session_id', 'occurred_at'], { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('production_cycles');
    await queryInterface.dropTable('shift_sessions');
  },
};
