import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import config from '../config/env.js';
import { AppError } from '../utils/helpers.js';

// Batas percobaan (P12) untuk endpoint yang memeriksa kata sandi. Yang
// dihitung hanya percobaan GAGAL (respons 4xx), jadi puluhan tablet yang login
// berhasil dari satu IP pabrik tidak saling mengunci.
//
//   email + IP   LOGIN_MAX_ATTEMPTS (10) per 15 menit: menebak kata sandi satu akun
//   IP           10 kali lipatnya: mencoba satu kata sandi ke banyak akun
//
// Hitungan disimpan di memori proses. Bila BE kelak berjalan di beberapa
// instance, pakai store bersama (Redis) agar batasnya tidak terkali.

const WINDOW_MS = 15 * 60 * 1000;

function limiter({ limit, keyGenerator }) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    keyGenerator,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next) => {
      const seconds = Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000));
      res.setHeader('Retry-After', seconds);
      next(new AppError(429, 'TOO_MANY_ATTEMPTS',
        `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(seconds / 60)} menit`, { retryAfterSec: seconds }));
    },
  });
}

const ip = (req) => ipKeyGenerator(req.ip);
const email = (req) => String(req.body?.email ?? '').trim().toLowerCase().slice(0, 150);

export const loginLimiter = [
  limiter({ limit: config.loginMaxAttempts * 10, keyGenerator: ip }),
  limiter({ limit: config.loginMaxAttempts, keyGenerator: (req) => `${email(req)}|${ip(req)}` }),
];

/** Ganti kata sandi memeriksa kata sandi lama: dibatasi per pengguna. */
export const passwordLimiter = limiter({ limit: config.loginMaxAttempts, keyGenerator: (req) => `user:${req.user.sub}` });
