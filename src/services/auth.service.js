import bcrypt from 'bcryptjs';
import { User, Role } from '../models/index.js';
import * as permissionRepo from '../repositories/permission.repository.js';
import { AppError } from '../utils/helpers.js';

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
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!valid || !user.isActive) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi salah');
  }
  return user;
}

/** Profil pengguna yang sedang login, beserta izinnya. */
export async function me(userId) {
  const user = await User.findByPk(userId, { include: [{ model: Role, as: 'role' }] });
  if (!user || !user.isActive) throw new AppError(401, 'USER_INACTIVE', 'Akun tidak aktif, silakan hubungi admin');

  const permissions = await permissionRepo.findByRoleName(user.role.name);
  return { id: user.id, name: user.name, role: user.role.name, permissions: [...permissions].sort() };
}
