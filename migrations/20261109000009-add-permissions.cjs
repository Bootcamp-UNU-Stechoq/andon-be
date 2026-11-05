'use strict';

// Izin baru untuk basis data yang sudah di-seed (basis data baru mendapatkannya
// dari seeder):
//   workorder:read_all  melihat work order semua mesin. Tanpa izin ini, work
//                       order dibatasi ke mesin yang dipegang pengguna.
//                       Menggantikan pengecekan nama peran 'Operator'.
//   user:read           membaca daftar pengguna (berisi email semua orang).
const GRANTS = [
  ['Admin', 'workorder:read_all'],
  ['Supervisor', 'workorder:read_all'],
  ['Admin', 'user:read'],
];

module.exports = {
  async up(queryInterface) {
    for (const [role, permission] of GRANTS) {
      await queryInterface.sequelize.query(
        `INSERT INTO role_permissions (role_id, permission)
         SELECT id, :permission FROM roles WHERE name = :role
         ON CONFLICT (role_id, permission) DO NOTHING`,
        { replacements: { role, permission } },
      );
    }
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('role_permissions', { permission: ['workorder:read_all', 'user:read'] });
  },
};
