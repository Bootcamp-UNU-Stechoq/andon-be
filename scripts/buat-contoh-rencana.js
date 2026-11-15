// Membuat berkas rencana bulanan contoh untuk kelas P6 (bagian 2):
//   docs/contoh/rencana-2026-12-bersih.xlsx       semua baris benar
//   docs/contoh/rencana-2026-12-bermasalah.xlsx   8 baris dengan kesalahan berbeda
//
// Isinya cocok dengan data seeder (mesin MC-01..03, item P-001..P-004,
// shift Pagi/Malam). Jalankan: npm run contoh:rencana
import fs from 'node:fs';
import path from 'node:path';
import { buildTemplate } from '../src/services/planWorkbook.js';

const MONTH = '2026-12';
const outDir = path.join(import.meta.dirname, '..', 'docs', 'contoh');

// Setiap hari kerja (Senin–Sabtu): tiga mesin dengan item yang terdaftar di mesinnya
const PLAN = [
  ['MC-01', 'P-001', 'Pagi', 800, 30, 15],
  ['MC-02', 'P-002', 'Pagi', 500, 45, 15],
  ['MC-03', 'P-003', 'Malam', 6000, 4, 10],
];

function workingDays() {
  const days = [];
  for (let d = 1; d <= 31; d += 1) {
    const date = new Date(Date.UTC(2026, 11, d));
    if (date.getUTCDay() !== 0) days.push(date);
  }
  return days;
}

// Kolom: Tanggal | Mesin | Part | Shift | Rencana | CT (detik) | Dandori (menit).
// Tanggal ditulis sebagai sel tanggal Excel sungguhan (bukan teks).
const clean = workingDays().flatMap((date) => PLAN.map(([machine, part, shift, qty, ct, dandori]) => (
  [date, machine, part, shift, qty, ct, dandori]
)));

// Salinan berkas bersih dengan kesalahan di baris tertentu (nomor baris Excel = indeks + 2)
const broken = clean.map((row) => [...row]);
const breakRow = (line, change) => change(broken[line - 2]);
breakRow(5, (r) => { r[1] = 'MC-09'; }); //             Mesin MC-09 tidak ditemukan
breakRow(9, (r) => { r[2] = 'P-003'; }); //             Part P-003 tidak terdaftar di mesin MC-02
breakRow(14, (r) => { r[0] = new Date(Date.UTC(2027, 0, 2)); }); // di luar bulan 2026-12
breakRow(20, (r) => { r[4] = 0; }); //                  Rencana harus > 0
breakRow(26, (r) => { r[3] = 'Sore'; }); //             Shift Sore tidak ditemukan
breakRow(31, (r) => { r[2] = 'P-004'; r[1] = 'MC-01'; }); // Part P-004 nonaktif
breakRow(37, (r) => { r[5] = 'cepat'; }); //            CT bukan angka
breakRow(42, (r) => { r.splice(0, 7, ...broken[40 - 2]); }); // duplikat baris 40

fs.mkdirSync(outDir, { recursive: true });
for (const [name, rows] of [['bersih', clean], ['bermasalah', broken]]) {
  const file = path.join(outDir, `rencana-${MONTH}-${name}.xlsx`);
  fs.writeFileSync(file, await buildTemplate(rows));
  console.log(`${file} (${rows.length} baris)`);
}
