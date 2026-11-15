import ExcelJS from 'exceljs';
import { AppError } from '../utils/helpers.js';

// Membaca berkas rencana bulanan (.xlsx) menjadi baris mentah, tanpa basis data.
//
// Bentuk berkas: lembar pertama, baris 1 judul kolom, data mulai baris 2.
//   Tanggal | Mesin | Part | Shift | Rencana | CT (detik) | Dandori (menit)
// Urutan kolom bebas; judul dicocokkan tanpa peduli huruf besar/kecil.
// CT dan Dandori boleh tidak ada (CT item dan 0 menit).

export const MAX_ROWS = 5000;

// Judul kolom → field. Dicocokkan setelah dinormalkan: huruf kecil, tanpa
// spasi dan tanda baca ("CT (detik)" → "ctdetik").
const COLUMNS = [
  { field: 'date', label: 'Tanggal', match: (h) => h === 'tanggal' },
  { field: 'machineCode', label: 'Mesin', match: (h) => h === 'mesin' },
  { field: 'partNumber', label: 'Part', match: (h) => h === 'part' },
  { field: 'shiftName', label: 'Shift', match: (h) => h === 'shift' },
  { field: 'plannedQty', label: 'Rencana', match: (h) => h === 'rencana' },
  { field: 'plannedCtSec', label: 'CT (detik)', match: (h) => h.startsWith('ct'), optional: true },
  { field: 'plannedDandoriMin', label: 'Dandori (menit)', match: (h) => h.startsWith('dandori'), optional: true },
];

export const TEMPLATE_HEADERS = COLUMNS.map((column) => column.label);

const normalizeHeader = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Isi sel ExcelJS → nilai biasa (rumus → hasilnya, rich text → teks). */
function plain(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date || typeof value !== 'object') return value;
  if ('result' in value) return plain(value.result);
  if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
  if ('text' in value) return plain(value.text);
  return null;
}

const isBlank = (value) => value === null || (typeof value === 'string' && value.trim() === '');

/** Tanggal di sel → 'YYYY-MM-DD', atau teks aslinya bila tidak bisa dibaca. */
export function toIsoDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  // Nomor seri Excel (sel tanggal yang formatnya hilang): 1 = 1900-01-01
  if (typeof value === 'number') {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 864e5).toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  const dmy = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return text;
}

/**
 * @returns {Promise<Array<{ line: number, date, machineCode, partNumber, shiftName, plannedQty, plannedCtSec, plannedDandoriMin }>>}
 *   nilai apa adanya dari sel (belum divalidasi); `line` = nomor baris di Excel
 */
export async function readPlanWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new AppError(400, 'INVALID_FILE', 'Berkas tidak bisa dibaca. Pastikan berformat .xlsx (Excel 2007 ke atas)');
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new AppError(400, 'INVALID_FILE', 'Berkas tidak berisi lembar kerja');

  // Posisi kolom dari judul di baris 1
  const positions = {};
  sheet.getRow(1).eachCell((cell, col) => {
    const header = normalizeHeader(plain(cell.value));
    const column = COLUMNS.find((c) => !(c.field in positions) && c.match(header));
    if (column) positions[column.field] = col;
  });
  const missing = COLUMNS.filter((c) => !c.optional && !(c.field in positions)).map((c) => c.label);
  if (missing.length > 0) {
    throw new AppError(400, 'INVALID_FILE',
      `Kolom ${missing.join(', ')} tidak ditemukan di baris 1. Judul kolom: ${TEMPLATE_HEADERS.join(', ')}`);
  }

  const rows = [];
  for (let line = 2; line <= sheet.rowCount; line += 1) {
    const row = sheet.getRow(line);
    const values = Object.fromEntries(COLUMNS.map((c) => [c.field, c.field in positions ? plain(row.getCell(positions[c.field]).value) : null]));
    if (Object.values(values).every(isBlank)) continue; // baris kosong dilewati
    if (rows.length === MAX_ROWS) {
      throw new AppError(400, 'INVALID_FILE', `Berkas berisi lebih dari ${MAX_ROWS} baris rencana`);
    }
    rows.push({
      line,
      ...values,
      date: isBlank(values.date) ? null : toIsoDate(values.date),
    });
  }
  if (rows.length === 0) throw new AppError(400, 'INVALID_FILE', 'Berkas tidak berisi baris rencana (data mulai baris 2)');
  return rows;
}

/** Buffer .xlsx kosong berjudul kolom lengkap, untuk diunduh sebagai templat. */
export async function buildTemplate(rows = []) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Rencana');
  sheet.columns = TEMPLATE_HEADERS.map((header) => ({ header, width: Math.max(12, header.length + 4) }));
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
