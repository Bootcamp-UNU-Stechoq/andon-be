import * as permissionRepo from '../repositories/permission.repository.js';
import { AppError } from '../utils/helpers.js';

// Bertanya "bolehkah kamu?". Dipasang SETELAH authenticate, karena membaca
// req.user.sub yang diisi authenticate.
//
// authorize adalah fungsi yang menghasilkan middleware:
//   router.post('/', authenticate, authorize('masterdata:write'), ...)
//
// Izin yang dimiliki disimpan di req.permissions, dipakai service untuk
// filter baris (misalnya workorder:read_all).

function permissionCheck(isAllowed) {
  return async (req, res, next) => {
    try {
      const owned = await permissionRepo.findForUser(req.user.sub);
      if (!owned) {
        return next(new AppError(401, 'USER_INACTIVE', 'Akun tidak aktif, silakan hubungi admin'));
      }
      if (!isAllowed(owned)) {
        return next(new AppError(403, 'FORBIDDEN', 'Anda tidak berhak melakukan aksi ini'));
      }
      req.permissions = owned;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Wajib punya SEMUA izin yang disebut. */
export const authorize = (...needed) => permissionCheck((owned) => needed.every((p) => owned.has(p)));

/** Cukup punya SALAH SATU izin yang disebut (misalnya GET /machines untuk layar Andon). */
export const authorizeAny = (...anyOf) => permissionCheck((owned) => anyOf.some((p) => owned.has(p)));

export default authorize;
