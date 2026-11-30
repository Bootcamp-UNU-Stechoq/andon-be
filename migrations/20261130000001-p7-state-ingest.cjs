'use strict';

// P7: mesin keadaan dan layanan ingest.
//   machine_state_logs   satu baris = satu keadaan mesin (RUNNING, STOP, BREAK, SETUP)
//   downtime_logs        satu baris = satu jeda (abnormality, break, dandori)
//   defect_logs          input NG dari Playground (REST)
//   machine_connections  Playground mesin itu sedang tersambung atau tidak
//   ingest_errors        event socket yang ditolak, untuk ditelusuri QA
//   production_cycles.state_log_id  segmen RUNNING tempat Shoot jatuh
//   v_cycle_ct           CT aktual dihitung saat dibaca (LAG per segmen RUNNING)
const STATES = ['RUNNING', 'STOP', 'BREAK', 'SETUP'];
const DOWNTIME_TYPES = ['ABNORMALITY', 'BREAK', 'SETUP'];
const list = (values) => values.map((v) => `'${v}'`).join(', ');

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const now = { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') };

      await queryInterface.createTable('machine_state_logs', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        machine_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'machines', key: 'id' }, onDelete: 'RESTRICT' },
        shift_session_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'shift_sessions', key: 'id' }, onDelete: 'CASCADE' },
        state: { type: Sequelize.STRING(10), allowNull: false },
        started_at: { type: Sequelize.DATE, allowNull: false },
        // Kosong = keadaan yang sedang berjalan
        ended_at: { type: Sequelize.DATE },
        // messageId event `state` yang membuka baris ini; kosong untuk RUNNING dari start shift
        message_id: { type: Sequelize.UUID, unique: true },
        created_at: now,
      }, { transaction });
      // Satu mesin hanya punya satu keadaan berjalan
      await queryInterface.addIndex('machine_state_logs', ['machine_id'], {
        unique: true, name: 'machine_state_logs_one_open_per_machine', where: { ended_at: null }, transaction,
      });
      await queryInterface.addIndex('machine_state_logs', ['shift_session_id', 'started_at'], { transaction });

      await queryInterface.createTable('downtime_logs', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        machine_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'machines', key: 'id' }, onDelete: 'RESTRICT' },
        shift_session_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'shift_sessions', key: 'id' }, onDelete: 'CASCADE' },
        type: { type: Sequelize.STRING(12), allowNull: false },
        abnormality_id: { type: Sequelize.INTEGER, references: { model: 'abnormalities', key: 'id' }, onDelete: 'RESTRICT' },
        production_setup_id: { type: Sequelize.INTEGER, references: { model: 'production_setups', key: 'id' }, onDelete: 'RESTRICT' },
        started_at: { type: Sequelize.DATE, allowNull: false },
        ended_at: { type: Sequelize.DATE },
        // Diisi saat jeda berakhir; jeda berjalan dihitung now() - started_at
        duration_sec: { type: Sequelize.DECIMAL(10, 2) },
        created_at: now,
      }, { transaction });
      await queryInterface.addIndex('downtime_logs', ['machine_id'], {
        unique: true, name: 'downtime_logs_one_open_per_machine', where: { ended_at: null }, transaction,
      });
      await queryInterface.addIndex('downtime_logs', ['shift_session_id', 'type'], { transaction });

      await queryInterface.createTable('defect_logs', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        shift_session_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'shift_sessions', key: 'id' }, onDelete: 'CASCADE' },
        machine_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'machines', key: 'id' }, onDelete: 'RESTRICT' },
        defect_id: { type: Sequelize.INTEGER, allowNull: false, references: { model: 'defects', key: 'id' }, onDelete: 'RESTRICT' },
        qty: { type: Sequelize.INTEGER, allowNull: false },
        note: { type: Sequelize.STRING(500) },
        reported_by: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        occurred_at: { type: Sequelize.DATE, allowNull: false },
        created_at: now,
      }, { transaction });
      await queryInterface.addIndex('defect_logs', ['shift_session_id'], { transaction });

      await queryInterface.createTable('machine_connections', {
        machine_id: { type: Sequelize.INTEGER, primaryKey: true, references: { model: 'machines', key: 'id' }, onDelete: 'CASCADE' },
        is_connected: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        last_seen_at: { type: Sequelize.DATE, allowNull: false },
      }, { transaction });

      await queryInterface.createTable('ingest_errors', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        event: { type: Sequelize.STRING(20), allowNull: false },
        payload: { type: Sequelize.JSONB },
        code: { type: Sequelize.STRING(40), allowNull: false },
        message: { type: Sequelize.TEXT, allowNull: false },
        user_id: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        created_at: now,
      }, { transaction });
      await queryInterface.addIndex('ingest_errors', ['created_at'], { transaction });

      await queryInterface.addColumn('production_cycles', 'state_log_id', {
        type: Sequelize.BIGINT, references: { model: 'machine_state_logs', key: 'id' }, onDelete: 'SET NULL',
      }, { transaction });

      await queryInterface.sequelize.query(`
        ALTER TABLE machine_state_logs
          ADD CONSTRAINT machine_state_logs_state_check CHECK (state IN (${list(STATES)})),
          ADD CONSTRAINT machine_state_logs_range_check CHECK (ended_at IS NULL OR ended_at >= started_at);
        ALTER TABLE downtime_logs
          ADD CONSTRAINT downtime_logs_type_check CHECK (type IN (${list(DOWNTIME_TYPES)})),
          ADD CONSTRAINT downtime_logs_abnormality_check CHECK (type <> 'ABNORMALITY' OR abnormality_id IS NOT NULL),
          ADD CONSTRAINT downtime_logs_setup_check CHECK (type <> 'SETUP' OR production_setup_id IS NOT NULL),
          ADD CONSTRAINT downtime_logs_range_check CHECK (ended_at IS NULL OR ended_at >= started_at);
        ALTER TABLE defect_logs ADD CONSTRAINT defect_logs_qty_check CHECK (qty > 0);
      `, { transaction });

      // Sesi P6 yang masih terbuka mendapat keadaan berjalannya, agar event
      // P7 berikutnya punya baris log untuk ditutup
      await queryInterface.sequelize.query(`
        INSERT INTO machine_state_logs (machine_id, shift_session_id, state, started_at)
        SELECT machine_id, id, state, state_since FROM shift_sessions
        WHERE finished_at IS NULL AND state IN (${list(STATES)})
      `, { transaction });

      // Shoot pertama tiap segmen RUNNING bernilai NULL. Shoot P6 (tanpa
      // state_log_id) dikelompokkan per sesi.
      await queryInterface.sequelize.query(`
        CREATE VIEW v_cycle_ct AS
        SELECT c.id, s.machine_id, c.shift_session_id, c.state_log_id, c.occurred_at,
               EXTRACT(EPOCH FROM c.occurred_at - LAG(c.occurred_at) OVER w) AS ct_actual_sec
        FROM production_cycles c
        JOIN shift_sessions s ON s.id = c.shift_session_id
        WINDOW w AS (PARTITION BY c.shift_session_id, c.state_log_id ORDER BY c.occurred_at, c.id)
      `, { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query('DROP VIEW IF EXISTS v_cycle_ct', { transaction });
      await queryInterface.removeColumn('production_cycles', 'state_log_id', { transaction });
      for (const table of ['ingest_errors', 'machine_connections', 'defect_logs', 'downtime_logs', 'machine_state_logs']) {
        await queryInterface.dropTable(table, { transaction });
      }
    });
  },
};
