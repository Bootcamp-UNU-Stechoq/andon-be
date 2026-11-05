'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('users', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      // Selalu disimpan dalam huruf kecil
      email: { type: Sequelize.STRING(150), allowNull: false, unique: true },
      // Hanya hash bcrypt, kata sandi asli tidak pernah disimpan
      password_hash: { type: Sequelize.STRING(100), allowNull: false },
      role_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'roles', key: 'id' },
        onDelete: 'RESTRICT',
      },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
    });

    // Mesin yang dipegang operator; dipakai filter baris work order
    await queryInterface.createTable('user_machines', {
      user_id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      machine_id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        references: { model: 'machines', key: 'id' },
        onDelete: 'RESTRICT',
      },
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('user_machines');
    await queryInterface.dropTable('users');
  },
};
