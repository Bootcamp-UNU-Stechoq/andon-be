'use strict';

// Sesuai modul P5 bagian 1. Yang disimpan hanya hash SHA-256 dari token;
// token asli hanya dipegang klien di cookie httpOnly.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('refresh_tokens', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      // Semua token turunan satu kali login berbagi family_id
      family_id: { type: Sequelize.UUID, allowNull: false },
      token_hash: { type: Sequelize.CHAR(64), allowNull: false, unique: true },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      // Kosong = masih aktif
      revoked_at: { type: Sequelize.DATE },
      replaced_by_id: { type: Sequelize.BIGINT, references: { model: 'refresh_tokens', key: 'id' } },
      user_agent: { type: Sequelize.TEXT },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });
    await queryInterface.addIndex('refresh_tokens', ['family_id'], { name: 'idx_refresh_tokens_family' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('refresh_tokens');
  },
};
