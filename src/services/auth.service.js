import bcrypt from 'bcryptjs';
import { sequelize, User, Role } from '../models/index.js';
import * as tokenService from './token.service.js';
import * as audit from './audit.service.js';
import * as hub from '../realtime/hub.js';
import * as permissionRepo from '../repositories/permission.repository.js';
import { AppError } from '../utils/helpers.js';

// Hash pengganti untuk email yang tidak terdaftar. bcrypt.compare tetap
// dijalankan, sehingga waktu respons sama dan penyerang tidak bisa menebak
// email mana yang terdaftar dari lamanya respons.
const DUMMY_HASH = await bcrypt.hash('bukan-kata-sandi-siapa-pun', 10);

/**
 * Cocokkan email dan kata sandi. Pesannya sengaja sama untuk email tidak
 * terdaftar, kata sandi salah, dan akun nonaktif, supaya penyerang tidak bisa
 * menebak email mana yang terdaftar.
 */
export async function verifyCredentials({ email, password }) {
  // Hanya di sini hash kata sandi ikut dibaca. Tanpa scope withPassword,
  // user.passwordHash undefined dan login selalu gagal.
  const user = await User.scope('withPassword').findOne({
    where: { email: email.toLowerCase() },
    include: [{ model: Role, as: 'role' }],
  });
  const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid || !user.isActive) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah');
  }
  return user;
}

/** Profil pengguna yang sedang login, beserta izinnya. */
export async function me(userId) {
  const user = await User.findByPk(userId, { include: [{ model: Role, as: 'role' }] });
  const permissions = user && await permissionRepo.findForUser(userId);
  if (!permissions) throw new AppError(401, 'USER_INACTIVE', 'Akun tidak aktif, silakan hubungi admin');

  return {
    id: user.id, name: user.name, email: user.email, nik: user.nik, role: user.role.name, permissions: [...permissions].sort(),
  };
}

/**
 * Ganti kata sandi sendiri (P12). Semua sesi lama dicabut, termasuk di
 * perangkat lain; pemanggil langsung mendapat sesi baru agar tidak perlu login ulang.
 */
export async function changePassword(userId, { currentPassword, newPassword }, { userAgent } = {}) {
  const user = await User.scope('withPassword').findByPk(userId, { include: [{ model: Role, as: 'role' }] });
  if (!user?.isActive) throw new AppError(401, 'USER_INACTIVE', 'Akun tidak aktif, silakan hubungi admin');
  if (!await bcrypt.compare(currentPassword, user.passwordHash)) {
    // 400 per field, bukan 401: access token-nya sah, FE tidak boleh logout
    throw new AppError(400, 'VALIDATION_ERROR', 'Kata sandi saat ini salah',
      [{ path: ['currentPassword'], message: 'Kata sandi saat ini salah', code: 'custom' }]);
  }
  const passwordHash = await bcrypt.hash(newPassword, 10);
  const refreshToken = await sequelize.transaction(async (transaction) => {
    await user.update({ passwordHash }, { transaction });
    await tokenService.revokeAllForUser(userId, { transaction });
    await audit.record({
      userId, action: 'UPDATE', entity: 'users', entityId: userId, entityLabel: user.name, changes: [{ field: 'password', from: null, to: null }],
    }, { transaction });
    return (await tokenService.issueRefresh(userId, { userAgent, transaction })).token;
  });
  hub.disconnectUser(userId);
  return { ...tokenService.signAccess(user), refreshToken };
}
