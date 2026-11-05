'use strict';

// Aturan per entitas dari pembagian tugas modul P5:
//   abnormality       kelompok penyebab dari daftar tetap (4M + 1E)
//   defect            tindakan dari daftar tetap
//   production setup  waktu standar > 0 menit
//
// Daftar ditulis ulang di sini (bukan di-import dari src/) agar migrasi tetap
// sama walau daftar di kode berubah kelak.
const CAUSE_GROUPS = ['MAN', 'MACHINE', 'MATERIAL', 'METHOD', 'ENVIRONMENT'];
const DEFECT_ACTIONS = ['REWORK', 'SCRAP'];

// Nilai untuk baris yang sudah ada. Kode dari seeder diberi nilai yang sesuai;
// baris lain (mis. buatan Postman) diberi nilai bawaan dan perlu dicek admin.
const ABNORMALITY_SEED = { 'AB-01': 'MACHINE', 'AB-02': 'MATERIAL', 'AB-03': 'MACHINE', 'AB-04': 'MACHINE' };
const DEFECT_SEED = { 'DF-01': 'SCRAP', 'DF-02': 'REWORK', 'DF-03': 'SCRAP' };
const SETUP_SEED = { 'ST-01': 45, 'ST-02': 15, 'ST-03': 10 };

async function addRequiredColumn(queryInterface, transaction, { table, column, type, seed, fallback }) {
  await queryInterface.addColumn(table, column, { type, allowNull: true }, { transaction });
  for (const [code, value] of Object.entries(seed)) {
    await queryInterface.bulkUpdate(table, { [column]: value }, { code }, { transaction });
  }
  await queryInterface.bulkUpdate(table, { [column]: fallback }, { [column]: null }, { transaction });
  await queryInterface.changeColumn(table, column, { type, allowNull: false }, { transaction });
}

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await addRequiredColumn(queryInterface, transaction, {
        table: 'abnormalities', column: 'cause_group', type: Sequelize.STRING(20), seed: ABNORMALITY_SEED, fallback: 'MACHINE',
      });
      await queryInterface.addConstraint('abnormalities', {
        fields: ['cause_group'], type: 'check', name: 'abnormalities_cause_group_check',
        where: { cause_group: CAUSE_GROUPS }, transaction,
      });

      await addRequiredColumn(queryInterface, transaction, {
        table: 'defects', column: 'action', type: Sequelize.STRING(20), seed: DEFECT_SEED, fallback: 'SCRAP',
      });
      await queryInterface.addConstraint('defects', {
        fields: ['action'], type: 'check', name: 'defects_action_check',
        where: { action: DEFECT_ACTIONS }, transaction,
      });

      await addRequiredColumn(queryInterface, transaction, {
        table: 'production_setups', column: 'standard_minutes', type: Sequelize.INTEGER, seed: SETUP_SEED, fallback: 30,
      });
      await queryInterface.addConstraint('production_setups', {
        fields: ['standard_minutes'], type: 'check', name: 'production_setups_standard_minutes_check',
        where: { standard_minutes: { [Sequelize.Op.gt]: 0 } }, transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeColumn('production_setups', 'standard_minutes', { transaction });
      await queryInterface.removeColumn('defects', 'action', { transaction });
      await queryInterface.removeColumn('abnormalities', 'cause_group', { transaction });
    });
  },
};
