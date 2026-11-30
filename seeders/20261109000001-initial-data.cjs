'use strict';

// Data awal: peran dan izin, satu akun uji per peran, masterdata contoh, dan
// work order contoh. Isinya sama dengan mock/db.json di starter FE, supaya FE
// bisa berpindah dari API tiruan ke BE ini tanpa perubahan data.
//
// Dijalankan SEKALI di awal (npm run db:seed), bukan di setiap rilis.
const bcrypt = require('bcryptjs');

// Tabel izin (modul P5 bagian 2 + kontrak FE bagian 2, termasuk peran Display).
// Tambahan tim:
//   workorder:read_all  melihat work order semua mesin; tanpa izin ini hanya
//                       mesin yang dipegang (filter baris Operator)
//   user:read           membaca daftar pengguna (berisi email semua orang)
const ROLE_PERMISSIONS = {
  Admin: ['masterdata:read', 'masterdata:write', 'user:read', 'workorder:read', 'workorder:read_all', 'workorder:write', 'workorder:approve', 'analytics:read', 'andon:read'],
  Supervisor: ['masterdata:read', 'workorder:read', 'workorder:read_all', 'workorder:write', 'workorder:approve', 'analytics:read', 'andon:read'],
  Operator: ['masterdata:read', 'workorder:read', 'production:operate'],
  Display: ['andon:read'],
};

const now = new Date();
const stamp = (rows) => rows.map((row) => ({ is_active: true, created_at: now, updated_at: now, ...row }));

// ID ditulis eksplisit agar sama dengan data FE, lalu sequence disetel ulang
// supaya data baru tidak bentrok dengan ID yang sudah ada.
async function resetSequence(queryInterface, table) {
  await queryInterface.sequelize.query(
    `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT COALESCE(MAX(id), 1) FROM ${table}))`,
  );
}

module.exports = {
  async up(queryInterface) {
    await queryInterface.bulkInsert('roles', stamp([
      { id: 1, name: 'Admin', description: 'Mengelola masterdata dan pengguna' },
      { id: 2, name: 'Supervisor', description: 'Menyusun dan menyetujui work order, membaca laporan' },
      { id: 3, name: 'Operator', description: 'Menjalankan mesin lewat Operator Playground' },
      { id: 4, name: 'Display', description: 'Akun layar Andon di lantai produksi' },
    ]));

    const roleIds = { Admin: 1, Supervisor: 2, Operator: 3, Display: 4 };
    await queryInterface.bulkInsert('role_permissions', Object.entries(ROLE_PERMISSIONS)
      .flatMap(([role, permissions]) => permissions.map((permission) => ({ role_id: roleIds[role], permission }))));

    await queryInterface.bulkInsert('machines', stamp([
      { id: 1, code: 'MC-01', name: 'Press 01', line: 'Line A' },
      { id: 2, code: 'MC-02', name: 'Press 02', line: 'Line A' },
      { id: 3, code: 'MC-03', name: 'Press 03', line: 'Line B' },
    ]));

    // bulkInsert tidak menjalankan hook model, jadi hash dibuat di sini
    const passwordHash = await bcrypt.hash('password123', 10);
    await queryInterface.bulkInsert('users', stamp([
      { id: 1, nik: '10001', name: 'Admin Pabrik', email: 'admin@contoh.id', password_hash: passwordHash, role_id: 1 },
      { id: 2, nik: '10002', name: 'Sari Supervisor', email: 'supervisor@contoh.id', password_hash: passwordHash, role_id: 2 },
      { id: 3, nik: '10003', name: 'Budi Operator', email: 'operator@contoh.id', password_hash: passwordHash, role_id: 3 },
      { id: 4, nik: '10004', name: 'Layar Andon Line A', email: 'display@contoh.id', password_hash: passwordHash, role_id: 4 },
    ]));
    // Operator memegang MC-01 dan MC-02
    await queryInterface.bulkInsert('user_machines', [
      { user_id: 3, machine_id: 1 },
      { user_id: 3, machine_id: 2 },
    ]);

    // Celah 14:00–22:00 sengaja disisakan agar "tambah shift Siang" berhasil
    await queryInterface.bulkInsert('shifts', [
      ...stamp([
        { id: 1, name: 'Pagi', start_time: '06:00', end_time: '14:00', break_minutes: 60 },
        { id: 2, name: 'Malam', start_time: '22:00', end_time: '06:00', break_minutes: 45 },
      ]),
      { id: 3, name: 'Non-shift', start_time: '08:00', end_time: '17:00', break_minutes: 60, is_active: false, created_at: now, updated_at: now },
    ]);

    await queryInterface.bulkInsert('items', [
      ...stamp([
        { id: 1, part_number: 'P-001', part_name: 'Cover A', planned_ct_sec: 30 },
        { id: 2, part_number: 'P-002', part_name: 'Housing Saklar', planned_ct_sec: 45 },
        { id: 3, part_number: 'P-003', part_name: 'Gear Printer', planned_ct_sec: 4 },
      ]),
      { id: 4, part_number: 'P-004', part_name: 'Tutup Botol 28 mm', planned_ct_sec: 12, is_active: false, created_at: now, updated_at: now },
    ]);

    // Item yang boleh diproduksi tiap mesin (sesuai work order contoh di bawah)
    await queryInterface.bulkInsert('machine_items', [
      { machine_id: 1, item_id: 1 },
      { machine_id: 1, item_id: 2 },
      { machine_id: 2, item_id: 2 },
      { machine_id: 3, item_id: 3 },
    ]);

    await queryInterface.bulkInsert('abnormalities', stamp([
      { id: 1, code: 'AB-01', name: 'Mold bermasalah', cause_group: 'MACHINE' },
      { id: 2, code: 'AB-02', name: 'Material habis', cause_group: 'MATERIAL' },
      { id: 3, code: 'AB-03', name: 'Mesin error', cause_group: 'MACHINE' },
      { id: 4, code: 'AB-04', name: 'Robot pengambil macet', cause_group: 'MACHINE' },
    ]));

    await queryInterface.bulkInsert('production_setups', stamp([
      { id: 1, code: 'ST-01', name: 'Ganti mold', standard_minutes: 45 },
      { id: 2, code: 'ST-02', name: 'Ganti material', standard_minutes: 15 },
      { id: 3, code: 'ST-03', name: 'Purging', standard_minutes: 10 },
    ]));

    await queryInterface.bulkInsert('defects', stamp([
      { id: 1, code: 'DF-01', name: 'Short shot', action: 'SCRAP' },
      { id: 2, code: 'DF-02', name: 'Flash', action: 'REWORK' },
      { id: 3, code: 'DF-03', name: 'Sink mark', action: 'SCRAP' },
    ]));

    await queryInterface.bulkInsert('work_orders', [
      { id: 1, number: 'PROD-20261008-0001', production_date: '2026-10-08', machine_id: 1, item_id: 1, plan_qty: 800, planned_ct_sec: 30, status: 'APPROVED' },
      { id: 2, number: 'PROD-20261008-0002', production_date: '2026-10-08', machine_id: 2, item_id: 2, plan_qty: 500, planned_ct_sec: 45, status: 'APPROVED' },
      { id: 3, number: 'PROD-20261008-0003', production_date: '2026-10-08', machine_id: 3, item_id: 3, plan_qty: 6000, planned_ct_sec: 4, status: 'APPROVED' },
      { id: 4, number: 'PROD-20261009-0001', production_date: '2026-10-09', machine_id: 1, item_id: 2, plan_qty: 600, planned_ct_sec: 45, status: 'DRAFT' },
    // shift_id dan planned_ct_sec ada sejak migrasi P6 (…16000002); seeder ini
    // hanya dijalankan pada basis data baru, setelah semua migrasi
    ].map((row) => ({ ...row, shift_id: 1, created_at: now, updated_at: now })));

    for (const table of ['roles', 'role_permissions', 'machines', 'users', 'shifts', 'items', 'abnormalities', 'production_setups', 'defects', 'work_orders']) {
      await resetSequence(queryInterface, table);
    }
  },

  async down(queryInterface) {
    // Urutan terbalik dari up karena foreign key
    for (const table of ['refresh_tokens', 'ingest_errors', 'machine_connections', 'defect_logs', 'downtime_logs', 'production_cycles', 'machine_state_logs', 'shift_sessions', 'work_order_histories', 'work_orders', 'monthly_plans', 'machine_items', 'defects', 'production_setups', 'abnormalities', 'items', 'shifts', 'user_machines', 'users', 'machines', 'role_permissions', 'roles']) {
      await queryInterface.bulkDelete(table, null, {});
    }
  },
};
