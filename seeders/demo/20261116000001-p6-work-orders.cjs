'use strict';

// Data contoh P6 (prasyarat kelas FE P06): work order tanggal 23 Nov 2026
// dalam berbagai status, termasuk minimal tiga APPROVED untuk akun Operator
// (MC-01 dan MC-02) dan dua APPROVED di MC-01 untuk menguji 409 MACHINE_BUSY.
//
// Aman dijalankan ulang (ON CONFLICT DO NOTHING), sehingga basis data staging
// yang sudah di-seed di P5 cukup menjalankan:
//   npm run db:seed:p6
//
// PROD-20261123-0001 sengaja ber-CT 3 detik agar auto-shoot terasa saat demo.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Seeder demo tidak boleh dijalankan di produksi (NODE_ENV=production)');
}

const WORK_ORDERS = [
  // number, tanggal, mesin, item, shift, rencana, CT, status
  ['PROD-20261123-0001', '2026-11-23', 'MC-01', 'P-001', 'Pagi', 800, 3, 'APPROVED'],
  ['PROD-20261123-0002', '2026-11-23', 'MC-01', 'P-002', 'Malam', 600, 45, 'APPROVED'],
  ['PROD-20261123-0003', '2026-11-23', 'MC-02', 'P-002', 'Pagi', 500, 45, 'APPROVED'],
  ['PROD-20261123-0004', '2026-11-23', 'MC-03', 'P-003', 'Pagi', 6000, 4, 'WAITING_APPROVAL'],
  ['PROD-20261123-0005', '2026-11-23', 'MC-02', 'P-002', 'Malam', 400, 45, 'WAITING_APPROVAL'],
  ['PROD-20261124-0001', '2026-11-24', 'MC-01', 'P-001', 'Pagi', 800, 30, 'DRAFT'],
];

// Riwayat yang dibuat untuk tiap status akhir (user 2 = Sari Supervisor)
const HISTORY = {
  DRAFT: [['CREATE', null, 'DRAFT']],
  WAITING_APPROVAL: [['CREATE', null, 'DRAFT'], ['SUBMIT', 'DRAFT', 'WAITING_APPROVAL']],
  APPROVED: [['CREATE', null, 'DRAFT'], ['SUBMIT', 'DRAFT', 'WAITING_APPROVAL'], ['APPROVE', 'WAITING_APPROVAL', 'APPROVED']],
};

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const [number, date, machine, item, shift, qty, ct, status] of WORK_ORDERS) {
        const [rows] = await queryInterface.sequelize.query(`
          INSERT INTO work_orders (number, production_date, machine_id, item_id, shift_id, plan_qty, planned_ct_sec, status, created_at, updated_at)
          SELECT :number, :date, m.id, i.id, s.id, :qty, :ct, :status, now(), now()
          FROM machines m, items i, shifts s
          WHERE m.code = :machine AND i.part_number = :item AND s.name = :shift
          ON CONFLICT (number) DO NOTHING
          RETURNING id
        `, { replacements: { number, date, machine, item, shift, qty, ct, status }, transaction });

        // Baris sudah ada (seeder dijalankan ulang): riwayatnya tidak ditambah lagi
        if (rows.length === 0) continue;
        for (const [action, from, to] of HISTORY[status]) {
          await queryInterface.sequelize.query(`
            INSERT INTO work_order_histories (work_order_id, action, from_status, to_status, user_id, created_at)
            SELECT :id, :action, :from, :to, u.id, now() FROM (SELECT 1) one
            LEFT JOIN users u ON u.email = 'supervisor@contoh.id'
          `, { replacements: { id: rows[0].id, action, from, to }, transaction });
        }
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('work_orders', { number: WORK_ORDERS.map(([number]) => number) });
  },
};
