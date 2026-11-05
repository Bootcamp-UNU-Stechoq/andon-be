'use strict';

// Enam masterdata produksi. Tidak ada yang dihapus: semuanya punya is_active,
// karena data lama (work order, laporan) tetap merujuk ke baris ini.
const timestamps = (Sequelize) => ({
  is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
  created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
  updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
});

const codeTable = (Sequelize) => ({
  id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
  code: { type: Sequelize.STRING(20), allowNull: false, unique: true },
  name: { type: Sequelize.STRING(100), allowNull: false },
  ...timestamps(Sequelize),
});

module.exports = {
  async up(queryInterface, Sequelize) {
    // Jam dinding pabrik dalam WIB, format HH:mm (kontrak FE bagian 3)
    await queryInterface.createTable('shifts', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      start_time: { type: Sequelize.STRING(5), allowNull: false },
      end_time: { type: Sequelize.STRING(5), allowNull: false },
      break_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      ...timestamps(Sequelize),
    });

    await queryInterface.createTable('machines', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(20), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      line: { type: Sequelize.STRING(50), allowNull: false },
      ...timestamps(Sequelize),
    });

    await queryInterface.createTable('items', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      part_number: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      part_name: { type: Sequelize.STRING(100), allowNull: false },
      // Cycle time rencana dalam detik, boleh pecahan (misalnya 4.5)
      planned_ct_sec: { type: Sequelize.DECIMAL(8, 2), allowNull: false },
      ...timestamps(Sequelize),
    });

    await queryInterface.createTable('abnormalities', codeTable(Sequelize));
    await queryInterface.createTable('production_setups', codeTable(Sequelize));
    await queryInterface.createTable('defects', codeTable(Sequelize));
  },

  async down(queryInterface) {
    for (const table of ['defects', 'production_setups', 'abnormalities', 'items', 'machines', 'shifts']) {
      await queryInterface.dropTable(table);
    }
  },
};
