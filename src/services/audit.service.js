import { z } from 'zod';
import { AuditLog, User } from '../models/index.js';
import { isCalendarDate } from '../validators/index.js';
import { AppError, parsePagination, zodDetails } from '../utils/helpers.js';
import { Op } from 'sequelize';

// Audit (P12): siapa mengubah apa dan kapan. Ditulis di transaksi yang sama
// dengan perubahannya, jadi tidak ada perubahan tanpa catatan dan tidak ada
// catatan untuk perubahan yang batal.
//
// Riwayat status work order tetap di work_order_histories; di sini hanya
// masterdata, pengguna, dan kata sandi.

const IGNORED = new Set(['id', 'createdAt', 'updatedAt']);

/**
 * Beda dua bentuk JSON (hasil `present`): [{ field, from, to }]. Fungsi murni.
 *   diff({ name: 'A', isActive: true }, { name: 'B', isActive: true }) → [{ field: 'name', from: 'A', to: 'B' }]
 */
export function diff(before, after) {
  return Object.keys({ ...before, ...after })
    .filter((field) => !IGNORED.has(field))
    .filter((field) => JSON.stringify(before?.[field] ?? null) !== JSON.stringify(after?.[field] ?? null))
    .map((field) => ({ field, from: before?.[field] ?? null, to: after?.[field] ?? null }));
}

export const labelOf = (row) => String(row.code ?? row.partNumber ?? row.name ?? row.id).slice(0, 150);

export function record({ userId, action, entity, entityId, entityLabel, changes = [] }, { transaction } = {}) {
  return AuditLog.create({ userId, action, entity, entityId, entityLabel, changes }, { transaction });
}

const querySchema = z.object({
  entity: z.string().max(30).optional(),
  entityId: z.coerce.number().int().positive().optional(),
  userId: z.coerce.number().int().positive().optional(),
  from: z.string().refine(isCalendarDate, 'from harus tanggal YYYY-MM-DD').optional(),
  to: z.string().refine(isCalendarDate, 'to harus tanggal YYYY-MM-DD').optional(),
});

/** Daftar terbaru di atas. from/to = tanggal WIB, inklusif. */
export async function list(query = {}) {
  const filled = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ''));
  const parsed = querySchema.safeParse(filled);
  if (!parsed.success) throw new AppError(400, 'INVALID_FILTER', 'Filter audit tidak valid', zodDetails(parsed.error));
  const { entity, entityId, userId, from, to } = parsed.data;

  const where = {};
  if (entity) where.entity = entity;
  if (entityId) where.entityId = entityId;
  if (userId) where.userId = userId;
  if (from || to) {
    where.createdAt = {
      ...(from && { [Op.gte]: new Date(`${from}T00:00:00+07:00`) }),
      ...(to && { [Op.lt]: new Date(Date.parse(`${to}T00:00:00+07:00`) + 86_400_000) }),
    };
  }

  const pagination = parsePagination(query);
  const { rows, count } = await AuditLog.findAndCountAll({
    where,
    include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
    order: [['id', 'DESC']],
    limit: pagination.limit,
    offset: pagination.offset,
  });
  return {
    rows: rows.map((row) => ({
      id: Number(row.id),
      createdAt: row.createdAt,
      user: row.user ? { id: row.user.id, name: row.user.name } : null,
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      entityLabel: row.entityLabel,
      changes: row.changes,
    })),
    meta: { page: pagination.page, limit: pagination.limit, total: count },
  };
}
