'use strict';

// Seeder ACUAN (P11): satu-satunya seeder yang dijalankan di produksi, sekali
// saat rilis pertama:
//   NODE_ENV=production npm run db:seed:reference
//
// Isinya hanya yang dibutuhkan sistem untuk bisa dipakai: peran, izin, akun
// Admin (untuk mengisi masterdata dan pengguna lewat dashboard), dan akun
// Display (layar Andon). Masterdata, akun Supervisor/Operator contoh, dan WO
// contoh ada di seeders/demo, yang TIDAK PERNAH dijalankan di produksi:
// angka demo akan tercampur dengan data sungguhan dan merusak laporan.
//
// Kata sandi:
//   produksi  SEED_ADMIN_PASSWORD dan SEED_DISPLAY_PASSWORD wajib (minimal 12
//             karakter); seeder berhenti bila kosong. Ganti setelah login pertama.
//   lainnya   password123 (akun uji kelas)
//
// Aman diulang: baris yang sudah ada tidak ditimpa (ON CONFLICT DO NOTHING).
const bcrypt = require('bcryptjs');

// Tabel izin (modul P5 bagian 2 + kontrak FE bagian 2, termasuk peran Display).
// Tambahan tim:
//   workorder:read_all  melihat work order semua mesin; tanpa izin ini hanya
//                       mesin yang dipegang (filter baris Operator)
//   user:read           membaca daftar pengguna (berisi email semua orang)
//   audit:read          membaca jejak perubahan masterdata dan pengguna (P12)
const ROLE_PERMISSIONS = {
  Admin: ['masterdata:read', 'masterdata:write', 'user:read', 'audit:read', 'workorder:read', 'workorder:read_all', 'workorder:write', 'workorder:approve', 'analytics:read', 'andon:read'],
  Supervisor: ['masterdata:read', 'workorder:read', 'workorder:read_all', 'workorder:write', 'workorder:approve', 'analytics:read', 'andon:read'],
  Operator: ['masterdata:read', 'workorder:read', 'production:operate'],
  Display: ['andon:read'],
};

const ROLES = [
  { id: 1, name: 'Admin', description: 'Mengelola masterdata dan pengguna' },
  { id: 2, name: 'Supervisor', description: 'Menyusun dan menyetujui work order, membaca laporan' },
  { id: 3, name: 'Operator', description: 'Menjalankan mesin lewat Operator Playground' },
  { id: 4, name: 'Display', description: 'Akun layar Andon di lantai produksi' },
];

// ID 1 dan 4 sama dengan data FE (mock) dan seeder demo sebelumnya
const ACCOUNTS = [
  { id: 1, nik: '10001', name: 'Admin Pabrik', email: 'admin@contoh.id', role_id: 1, passwordEnv: 'SEED_ADMIN_PASSWORD' },
  { id: 4, nik: '10004', name: 'Layar Andon Line A', email: 'display@contoh.id', role_id: 4, passwordEnv: 'SEED_DISPLAY_PASSWORD' },
];

function passwordFor(envName) {
  if (process.env.NODE_ENV !== 'production') return 'password123';
  const value = process.env[envName];
  if (!value || value.length < 12) {
    throw new Error(`${envName} wajib diisi (minimal 12 karakter) untuk seeder acuan produksi`);
  }
  return value;
}

async function resetSequence(queryInterface, table) {
  await queryInterface.sequelize.query(
    `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT COALESCE(MAX(id), 1) FROM ${table}))`,
  );
}

module.exports = {
  async up(queryInterface) {
    // Periksa kata sandi dulu, sebelum ada yang ditulis
    const passwords = ACCOUNTS.map((account) => passwordFor(account.passwordEnv));
    const now = new Date();
    const options = { ignoreDuplicates: true };

    await queryInterface.bulkInsert('roles', ROLES.map((role) => ({ ...role, is_active: true, created_at: now, updated_at: now })), options);
    await queryInterface.bulkInsert('role_permissions', Object.entries(ROLE_PERMISSIONS).flatMap(([role, permissions]) => (
      permissions.map((permission) => ({ role_id: ROLES.find((r) => r.name === role).id, permission }))
    )), options);

    // bulkInsert tidak menjalankan hook model, jadi hash dibuat di sini
    const users = await Promise.all(ACCOUNTS.map(async ({ passwordEnv, ...account }, index) => ({
      ...account, password_hash: await bcrypt.hash(passwords[index], 10), is_active: true, created_at: now, updated_at: now,
    })));
    await queryInterface.bulkInsert('users', users, options);

    for (const table of ['roles', 'users']) await resetSequence(queryInterface, table);
  },

  async down(queryInterface) {
    for (const table of ['refresh_tokens', 'users', 'role_permissions', 'roles']) {
      await queryInterface.bulkDelete(table, null, {});
    }
  },
};
