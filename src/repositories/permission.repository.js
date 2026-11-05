import { User, Role, RolePermission } from '../models/index.js';

// Izin dibaca dari basis data, bukan dari token, sehingga perubahan izin
// langsung berlaku tanpa login ulang. Bila beban baca menjadi masalah,
// hasil fungsi ini bisa di-cache di memori beberapa menit.
//
// Dicari lewat ID pengguna (sub di token), bukan nama peran di token, supaya:
//   - pengguna yang dinonaktifkan langsung ditolak, walau access token-nya
//     masih berlaku (umur token bisa 8 jam, lihat .env.example)
//   - mengganti nama peran atau memindahkan pengguna ke peran lain langsung
//     berlaku tanpa menunggu token baru

/**
 * @returns {Promise<Set<string> | null>} izin pengguna aktif; null bila
 *   pengguna tidak ada atau nonaktif. Peran nonaktif = tanpa izin.
 */
export async function findForUser(userId) {
  const user = await User.findByPk(userId, {
    attributes: ['id', 'isActive'],
    include: [{
      model: Role,
      as: 'role',
      attributes: ['id', 'isActive'],
      include: [{ model: RolePermission, as: 'permissions', attributes: ['permission'] }],
    }],
  });
  if (!user || !user.isActive) return null;
  if (!user.role.isActive) return new Set();
  return new Set(user.role.permissions.map((row) => row.permission));
}
