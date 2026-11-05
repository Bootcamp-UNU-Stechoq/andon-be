import jwt from 'jsonwebtoken';
import config from '../config/env.js';
import { AppError } from '../utils/helpers.js';

// Bertanya "kamu siapa?". Access token diverifikasi dari tanda tangannya saja,
// tanpa membuka basis data.
//
// Token kedaluwarsa dan token rusak dibedakan karena FE menanganinya berbeda:
//   TOKEN_EXPIRED → boleh refresh lalu ulangi request
//   TOKEN_INVALID → login ulang
export default function authenticate(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    return next(new AppError(401, 'UNAUTHENTICATED', 'Silakan login terlebih dahulu'));
  }

  try {
    req.user = jwt.verify(token, config.jwtAccessSecret); // { sub, role, iat, exp }
    next();
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    next(new AppError(401, code, 'Sesi tidak valid atau sudah berakhir'));
  }
}
