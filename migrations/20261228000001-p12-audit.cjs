'use strict';

// P12 · Audit perubahan masterdata, pengguna, dan kata sandi.
//   audit_logs         siapa mengubah apa, kapan, dari nilai berapa ke berapa.
//                      Hanya ditambah; tidak ada endpoint ubah atau hapus.
//   audit:read         izin membaca audit (Admin).
//   idx … expires_at   dipakai pembersihan harian refresh token.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable('audit_logs', {
        id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
        // Pelaku; kosong bila akunnya kelak dihapus dari basis data
        user_id: { type: Sequelize.INTEGER, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        action: { type: Sequelize.STRING(20), allowNull: false },
        entity: { type: Sequelize.STRING(30), allowNull: false },
        entity_id: { type: Sequelize.INTEGER, allowNull: false },
        // Kode atau nama saat kejadian, agar audit tetap terbaca setelah data berganti nama
        entity_label: { type: Sequelize.STRING(150), allowNull: false },
        // [{ field, from, to }]
        changes: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      }, { transaction });
      await queryInterface.addIndex('audit_logs', ['created_at'], { transaction });
      await queryInterface.addIndex('audit_logs', ['entity', 'entity_id'], { transaction });
      await queryInterface.addIndex('refresh_tokens', ['expires_at'], { transaction });
      await queryInterface.sequelize.query(
        `INSERT INTO role_permissions (role_id, permission)
         SELECT id, 'audit:read' FROM roles WHERE name = 'Admin'
         ON CONFLICT (role_id, permission) DO NOTHING`,
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.bulkDelete('role_permissions', { permission: 'audit:read' }, { transaction });
      await queryInterface.removeIndex('refresh_tokens', ['expires_at'], { transaction });
      await queryInterface.dropTable('audit_logs', { transaction });
    });
  },
};
