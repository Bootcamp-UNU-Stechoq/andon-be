import { sequelize, MonthlyPlan, Machine, Item, Shift, MachineItem } from '../models/index.js';
import { AppError, parsePagination, parseWith } from '../utils/helpers.js';
import { monthSchema, isCalendarDate } from '../validators/index.js';
import { readPlanWorkbook } from './planWorkbook.js';

// Rencana bulanan dua langkah (P6):
//   preview  membaca dan memvalidasi berkas per baris, TIDAK menyimpan apa pun
//   commit   memvalidasi ulang berkas yang sama, lalu menyimpan seluruhnya
//            atau tidak sama sekali (satu transaksi)
// Menyimpan rencana untuk satu bulan menimpa rencana bulan itu sebelumnya.
// Work order yang sudah dibentuk dari rencana lama tetap ada (monthly_plan_id
// menjadi kosong).

const text = (value) => (value === null || value === undefined ? '' : String(value).trim());

/** '12', 12, '12,5' → angka; teks lain → NaN. Sel kosong → null. */
function toNumber(value) {
  if (typeof value === 'number') return value;
  const raw = text(value);
  if (raw === '') return null;
  return /^-?\d+([.,]\d+)?$/.test(raw) ? Number(raw.replace(',', '.')) : Number.NaN;
}

/** Data pembanding: masterdata dimuat sekali per berkas, bukan per baris. */
async function loadLookups(transaction) {
  // Berurutan, bukan Promise.all: di dalam transaksi semua query memakai satu koneksi
  const machines = await Machine.findAll({ attributes: ['id', 'code', 'isActive'], transaction });
  const items = await Item.findAll({ attributes: ['id', 'partNumber', 'plannedCtSec', 'isActive'], transaction });
  const shifts = await Shift.findAll({ attributes: ['id', 'name', 'isActive'], transaction });
  const machineItems = await MachineItem.findAll({ transaction });
  return {
    machines: new Map(machines.map((m) => [m.code.toUpperCase(), m])),
    items: new Map(items.map((i) => [i.partNumber.toUpperCase(), i])),
    shifts: new Map(shifts.map((s) => [s.name.toLowerCase(), s])),
    machineItems: new Set(machineItems.map((mi) => `${mi.machineId}:${mi.itemId}`)),
  };
}

/**
 * Validasi per baris. Fungsi murni (lookups dari loadLookups), sehingga
 * pratinjau dan simpan pasti memakai aturan yang sama.
 *
 * @returns baris pratinjau { line, date, machineCode, partNumber, shiftName,
 *   plannedQty, plannedCtSec, plannedDandoriMin, errors[] } beserta `ids`
 *   (machineId, itemId, shiftId) untuk disimpan; `ids` tidak dikirim ke FE
 */
export function validateRows(rawRows, month, lookups) {
  const seen = new Map(); // tanggal:mesin:shift → nomor baris pertama

  return rawRows.map((raw) => {
    const errors = [];
    const machineCode = text(raw.machineCode);
    const partNumber = text(raw.partNumber);
    const shiftName = text(raw.shiftName);

    const { date } = raw;
    if (!date) errors.push('Tanggal wajib diisi');
    else if (!isCalendarDate(date)) errors.push('Tanggal tidak valid');
    else if (date.slice(0, 7) !== month) errors.push(`Tanggal ${date} di luar bulan ${month}`);

    const machine = machineCode && lookups.machines.get(machineCode.toUpperCase());
    if (!machineCode) errors.push('Kode mesin wajib diisi');
    else if (!machine) errors.push(`Mesin ${machineCode} tidak ditemukan`);
    else if (!machine.isActive) errors.push(`Mesin ${machineCode} nonaktif`);

    const item = partNumber && lookups.items.get(partNumber.toUpperCase());
    if (!partNumber) errors.push('Part number wajib diisi');
    else if (!item) errors.push(`Part ${partNumber} tidak ditemukan`);
    else if (!item.isActive) errors.push(`Part ${partNumber} nonaktif`);
    else if (machine && !lookups.machineItems.has(`${machine.id}:${item.id}`)) {
      errors.push(`Part ${partNumber} tidak terdaftar di mesin ${machineCode}`);
    }

    const shift = shiftName && lookups.shifts.get(shiftName.toLowerCase());
    if (!shiftName) errors.push('Shift wajib diisi');
    else if (!shift) errors.push(`Shift ${shiftName} tidak ditemukan`);
    else if (!shift.isActive) errors.push(`Shift ${shiftName} nonaktif`);

    const qty = toNumber(raw.plannedQty);
    if (!Number.isInteger(qty) || qty <= 0) errors.push('Rencana harus bilangan bulat lebih dari 0');

    // CT kosong = CT item
    const ctInput = toNumber(raw.plannedCtSec);
    const ct = ctInput === null ? (item?.plannedCtSec ?? null) : ctInput;
    if (ctInput !== null && !(ct > 0)) errors.push('CT harus lebih dari 0 detik');

    const dandoriInput = toNumber(raw.plannedDandoriMin);
    const dandori = dandoriInput ?? 0;
    if (!Number.isInteger(dandori) || dandori < 0) errors.push('Dandori harus bilangan bulat minimal 0 menit');

    if (machine && shift && date && isCalendarDate(date)) {
      const key = `${date}:${machine.id}:${shift.id}`;
      if (seen.has(key)) errors.push(`Duplikat dengan baris ${seen.get(key)} (tanggal, mesin, dan shift sama)`);
      else seen.set(key, raw.line);
    }

    // Nilai yang tidak bisa dibaca ditampilkan apa adanya, agar perencana
    // melihat isi sel yang salah
    const shown = (number, original) => (Number.isNaN(number) ? text(original) : number);
    return {
      line: raw.line,
      date,
      machineCode,
      partNumber,
      shiftName,
      plannedQty: shown(qty, raw.plannedQty),
      plannedCtSec: shown(ct, raw.plannedCtSec),
      plannedDandoriMin: shown(dandori, raw.plannedDandoriMin),
      errors,
      ids: { machineId: machine?.id, itemId: item?.id, shiftId: shift?.id },
    };
  });
}

const toPreviewRow = ({ ids, ...row }) => row;

function readInput(file, body) {
  if (!file) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Data tidak valid', [
      { path: ['file'], message: 'Berkas rencana (.xlsx) wajib diunggah di field file', code: 'custom' },
    ]);
  }
  if (!/\.xlsx$/i.test(file.originalname ?? '')) {
    throw new AppError(400, 'INVALID_FILE', 'Berkas harus berformat .xlsx');
  }
  return parseWith(monthSchema, body);
}

export async function preview(file, body) {
  const { month } = readInput(file, body);
  const rows = validateRows(await readPlanWorkbook(file.buffer), month, await loadLookups());
  const errorCount = rows.filter((row) => row.errors.length > 0).length;
  return { rows: rows.map(toPreviewRow), meta: { month, total: rows.length, errorCount } };
}

export async function commit(actor, file, body) {
  const { month } = readInput(file, body);
  const rawRows = await readPlanWorkbook(file.buffer);

  return sequelize.transaction(async (transaction) => {
    // Validasi ulang di dalam transaksi: masterdata bisa berubah sejak pratinjau
    const rows = validateRows(rawRows, month, await loadLookups(transaction));
    const invalid = rows.filter((row) => row.errors.length > 0);
    if (invalid.length > 0) {
      throw new AppError(422, 'PLAN_HAS_ERRORS',
        `${invalid.length} baris bermasalah, tidak ada yang disimpan. Perbaiki berkasnya, lalu pratinjau ulang`,
        { errorCount: invalid.length, rows: invalid.map(({ line, errors }) => ({ line, errors })) });
    }

    const replacedCount = await MonthlyPlan.destroy({ where: { month }, transaction });
    await MonthlyPlan.bulkCreate(rows.map((row) => ({
      month,
      productionDate: row.date,
      ...row.ids,
      plannedQty: row.plannedQty,
      plannedCtSec: row.plannedCtSec,
      plannedDandoriMin: row.plannedDandoriMin,
      createdBy: actor.sub,
    })), { transaction });
    return { month, rowCount: rows.length, replacedCount };
  });
}

export async function list(query = {}) {
  const { month } = parseWith(monthSchema, query);
  const pagination = parsePagination(query);
  const where = { month };
  if (query.machineId) where.machineId = Number(query.machineId) || 0;
  if (query.productionDate) where.productionDate = String(query.productionDate);

  const { rows, count } = await MonthlyPlan.findAndCountAll({
    where,
    attributes: ['id', 'productionDate', 'machineId', 'itemId', 'shiftId', 'plannedQty', 'plannedCtSec', 'plannedDandoriMin'],
    include: [
      { model: Machine, as: 'machine', attributes: ['id', 'code', 'name'] },
      { model: Item, as: 'item', attributes: ['id', 'partNumber', 'partName'] },
      { model: Shift, as: 'shift', attributes: ['id', 'name'] },
    ],
    order: [['productionDate', 'ASC'], [{ model: Machine, as: 'machine' }, 'code', 'ASC'], ['shiftId', 'ASC']],
    limit: pagination.limit,
    offset: pagination.offset,
  });
  return { rows: rows.map((row) => row.toJSON()), meta: { page: pagination.page, limit: pagination.limit, total: count } };
}
