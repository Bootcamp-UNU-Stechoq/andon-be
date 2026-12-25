import config from '../config/env.js';
import * as authService from '../services/auth.service.js';
import * as tokenService from '../services/token.service.js';
import { AppError, sendSuccess } from '../utils/helpers.js';

const COOKIE = 'refresh_token';
const cookieOptions = {
  httpOnly: true,                 // tidak terbaca JavaScript (aman dari XSS)
  secure: config.cookieSecure,    // hanya lewat HTTPS di staging dan produksi
  sameSite: 'lax',                // tidak terkirim dari form situs lain
  path: '/api/v1/auth',           // hanya terkirim ke endpoint auth
  maxAge: config.refreshTokenTtlDays * 864e5,
};

export async function login(req, res) {
  const user = await authService.verifyCredentials(req.body);
  const { token } = await tokenService.issueRefresh(user.id, { userAgent: req.get('user-agent') });
  res.cookie(COOKIE, token, cookieOptions);

  const { accessToken, expiresIn } = tokenService.signAccess(user);
  sendSuccess(res, {
    // `token` untuk starter FE saat ini (kontrak FE bagian 2),
    // `accessToken` untuk FE yang sudah memakai refresh token (modul P5). Isinya sama.
    token: accessToken,
    accessToken,
    expiresIn,
    user: { id: user.id, name: user.name, role: user.role.name },
  });
}

export async function refresh(req, res) {
  const presented = req.cookies?.[COOKIE];
  if (!presented) throw new AppError(401, 'REFRESH_MISSING', 'Silakan login terlebih dahulu');

  const { accessToken, expiresIn, refreshToken } = await tokenService.rotate(presented, req.get('user-agent'));
  res.cookie(COOKIE, refreshToken, cookieOptions);
  sendSuccess(res, { token: accessToken, accessToken, expiresIn });
}

export async function changePassword(req, res) {
  const { accessToken, expiresIn, refreshToken } = await authService.changePassword(
    req.user.sub, req.body, { userAgent: req.get('user-agent') },
  );
  res.cookie(COOKIE, refreshToken, cookieOptions);
  sendSuccess(res, { token: accessToken, accessToken, expiresIn });
}

export async function logout(req, res) {
  const presented = req.cookies?.[COOKIE];
  if (presented) await tokenService.revokeFamily(presented);
  // Opsi harus sama (terutama path), kalau tidak cookie tidak terhapus
  res.clearCookie(COOKIE, { ...cookieOptions, maxAge: undefined });
  res.status(204).end();
}

export async function me(req, res) {
  sendSuccess(res, await authService.me(req.user.sub));
}
