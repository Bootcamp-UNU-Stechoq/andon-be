import jwt from 'jsonwebtoken';
import config from '../config/env.js';
import * as permissionRepo from '../repositories/permission.repository.js';

/**
 * Middleware handshake Socket.IO: token dari `auth.token`, lalu izin dari
 * basis data (sama seperti REST: pengguna nonaktif langsung ditolak).
 *
 * Koneksi yang ditolak menghasilkan event `connect_error` di klien dengan
 * `err.message` berisi kode, dan `err.data` berisi { code, message }:
 *   UNAUTHENTICATED  token tidak dikirim
 *   TOKEN_EXPIRED    token habis → FE refresh lalu socket.connect()
 *   TOKEN_INVALID    token rusak → login ulang
 *   USER_INACTIVE    akun dinonaktifkan
 *   FORBIDDEN        tidak punya izin namespace
 * Socket.IO TIDAK menyambung ulang koneksi yang ditolak middleware.
 */
export function requirePermission(permission) {
  return async (socket, next) => {
    const reject = (code, message) => {
      const err = new Error(code);
      err.data = { code, message };
      next(err);
    };

    const token = socket.handshake.auth?.token;
    if (!token) return reject('UNAUTHENTICATED', 'Silakan login terlebih dahulu');

    let payload;
    try {
      payload = jwt.verify(token, config.jwtAccessSecret);
    } catch (err) {
      return err.name === 'TokenExpiredError'
        ? reject('TOKEN_EXPIRED', 'Sesi tidak valid atau sudah berakhir')
        : reject('TOKEN_INVALID', 'Sesi tidak valid atau sudah berakhir');
    }

    try {
      const owned = await permissionRepo.findForUser(payload.sub);
      if (!owned) return reject('USER_INACTIVE', 'Akun tidak aktif, silakan hubungi admin');
      if (!owned.has(permission)) return reject('FORBIDDEN', 'Anda tidak berhak melakukan aksi ini');
      socket.data.user = payload;
      next();
    } catch (err) {
      next(err);
    }
  };
}
