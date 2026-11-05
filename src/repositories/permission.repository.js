import { Role, RolePermission } from '../models/index.js';

// Izin dibaca dari basis data, bukan dari token, sehingga perubahan izin
// langsung berlaku tanpa login ulang. Bila beban baca menjadi masalah,
// hasil fungsi ini bisa di-cache di memori beberapa menit.

/** @returns {Promise<Set<string>>} izin milik peran aktif dengan nama ini */
export async function findByRoleName(roleName) {
  const rows = await RolePermission.findAll({
    attributes: ['permission'],
    include: [{ model: Role, attributes: [], where: { name: roleName, isActive: true } }],
  });
  return new Set(rows.map((row) => row.permission));
}
