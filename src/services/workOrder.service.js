import { WorkOrder, Machine, Item } from '../models/index.js';
import * as userRepo from '../repositories/user.repository.js';
import { AppError, parsePagination } from '../utils/helpers.js';

// RBAC menjawab "boleh membaca work order?". Fungsi di sini menjawab
// pertanyaan berikutnya: "work order yang mana?" (filter baris).
//
// Data milik siapa ditentukan dari token yang sudah diverifikasi server
// (actor.sub), bukan dari parameter yang dikirim klien.

const include = [
  { model: Machine, as: 'machine', attributes: ['id', 'code', 'name'] },
  { model: Item, as: 'item', attributes: ['id', 'partNumber', 'partName', 'plannedCtSec'] },
];

const present = (row) => {
  const json = row.toJSON();
  if (json.item) json.item.plannedCtSec = Number(json.item.plannedCtSec);
  return json;
};

/** Filter mesin sesuai peran. Operator selalu dibatasi ke mesinnya. */
async function machineScope(actor, requestedMachineId) {
  if (actor.role === 'Operator') {
    // ?machineId dari klien diabaikan untuk Operator
    return { machineId: await userRepo.findMachineIds(actor.sub) };
  }
  return requestedMachineId ? { machineId: Number(requestedMachineId) || 0 } : {};
}

export async function list(actor, query = {}) {
  const pagination = parsePagination(query);
  const where = await machineScope(actor, query.machineId);
  if (query.status) where.status = String(query.status);

  const { rows, count } = await WorkOrder.findAndCountAll({
    where,
    include,
    limit: pagination.limit,
    offset: pagination.offset,
    order: [['productionDate', 'DESC'], ['id', 'ASC']],
  });
  return { rows: rows.map(present), meta: { page: pagination.page, limit: pagination.limit, total: count } };
}

export async function getById(actor, id) {
  const where = { id, ...(await machineScope(actor)) };
  const row = await WorkOrder.findOne({ where, include });
  // Work order mesin lain dijawab 404, bukan 403, agar keberadaannya tidak bocor
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Work order tidak ditemukan');
  return present(row);
}
