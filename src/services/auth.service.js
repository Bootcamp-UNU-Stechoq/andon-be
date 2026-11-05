import bcrypt from 'bcryptjs';
import { User, Role } from '../models/index.js';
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

  return { id: user.id, name: user.name, role: user.role.name, permissions: [...permissions].sort() };
}
