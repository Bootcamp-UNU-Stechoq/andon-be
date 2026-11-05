import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import config from '../config/env.js';
import { AppError } from '../utils/helpers.js';
import { sequelize, RefreshToken, User, Role } from '../models/index.js';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/** Access token: JWT berumur pendek, payload { sub, role }. Jangan isi data rahasia. */
export function signAccess(user) {
  const accessToken = jwt.sign(
    { sub: user.id, role: user.role.name },
    config.jwtAccessSecret,
    { expiresIn: config.accessTokenTtl }, // '15m' di materi; lihat .env.example
  );
  const { iat, exp } = jwt.decode(accessToken);
  return { accessToken, expiresIn: exp - iat };
}

/** Refresh token: 48 byte acak. Yang disimpan hanya hash SHA-256-nya. */
export async function issueRefresh(userId, { familyId = crypto.randomUUID(), userAgent, transaction } = {}) {
  const token = crypto.randomBytes(48).toString('base64url');
  const row = await RefreshToken.create({
    userId,
    familyId,
    userAgent,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 864e5),
  }, { transaction });
  return { token, row };
}

/**
 * Tukar refresh token lama dengan pasangan token baru (rotasi).
 *
 * PENTING: di dalam transaksi tidak ada `throw`. Di managed transaction,
 * error memicu ROLLBACK, sehingga pencabutan keluarga pada kasus
 * REFRESH_REUSED ikut batal. Hasilnya dikembalikan dulu, lalu error
 * dilempar setelah transaksi selesai (COMMIT).
 */
export async function rotate(presented, userAgent) {
  const result = await sequelize.transaction(async (t) => {
    // lock: true = SELECT ... FOR UPDATE; refresh kedua yang bersamaan menunggu
    const current = await RefreshToken.findOne({
      where: { tokenHash: sha256(presented) }, transaction: t, lock: true,
    });
    if (!current) return { error: 'REFRESH_INVALID' };

    // Dicek SEBELUM kedaluwarsa, agar token curian yang sudah lewat masa
    // berlakunya tetap terdeteksi sebagai pemakaian ulang.
    if (current.revokedAt) {
      await RefreshToken.update({ revokedAt: new Date() }, {
        where: { familyId: current.familyId, revokedAt: null }, transaction: t,
      });
      return { error: 'REFRESH_REUSED' };
    }
    if (current.expiresAt < new Date()) return { error: 'REFRESH_EXPIRED' };

    const user = await User.findByPk(current.userId, { include: [{ model: Role, as: 'role' }], transaction: t });
    if (!user || !user.isActive) return { error: 'USER_INACTIVE' };

    const next = await issueRefresh(user.id, { familyId: current.familyId, userAgent, transaction: t });
    await current.update({ revokedAt: new Date(), replacedById: next.row.id }, { transaction: t });
    return { ...signAccess(user), refreshToken: next.token };
  });

  if (result.error) throw new AppError(401, result.error, 'Sesi tidak valid, silakan login ulang');
  return result;
}

/** Cabut semua sesi seorang pengguna, misalnya setelah kata sandinya diganti. */
export async function revokeAllForUser(userId, { transaction } = {}) {
  await RefreshToken.update({ revokedAt: new Date() }, { where: { userId, revokedAt: null }, transaction });
}

/** Logout: cabut seluruh keluarga token milik login ini. */
export async function revokeFamily(presented) {
  const row = await RefreshToken.findOne({ where: { tokenHash: sha256(presented) } });
  if (row) {
    await RefreshToken.update({ revokedAt: new Date() }, { where: { familyId: row.familyId, revokedAt: null } });
  }
}
