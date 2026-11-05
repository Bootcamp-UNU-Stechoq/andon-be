'use strict';

// NIK (nomor induk karyawan), unik seperti email. Disimpan huruf besar.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn('users', 'nik', { type: Sequelize.STRING(20), allowNull: true }, { transaction });

      // Pengguna yang sudah ada diberi NIK sementara agar kolom bisa NOT NULL.
      // Admin menggantinya dengan NIK asli lewat PATCH /users/:id.
      await queryInterface.sequelize.query(
        `UPDATE users SET nik = 'TMP-' || id WHERE nik IS NULL`,
        { transaction },
      );

      await queryInterface.changeColumn('users', 'nik', { type: Sequelize.STRING(20), allowNull: false }, { transaction });
      await queryInterface.addIndex('users', ['nik'], { unique: true, name: 'users_nik_key', transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('users', 'nik');
  },
};
