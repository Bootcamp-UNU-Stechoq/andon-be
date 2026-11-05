import * as permissionRepo from '../repositories/permission.repository.js';
import { AppError } from '../utils/helpers.js';

// Bertanya "bolehkah kamu?". Dipasang SETELAH authenticate, karena membaca
// req.user.role yang diisi authenticate.
//
// authorize adalah fungsi yang menghasilkan middleware:
//   router.post('/', authenticate, authorize('masterdata:write'), ...)

/** Wajib punya SEMUA izin yang disebut. */
export const authorize = (...needed) => async (req, res, next) => {
  try {
    const owned = await permissionRepo.findByRoleName(req.user.role);
    if (!needed.every((permission) => owned.has(permission))) {
      return next(new AppError(403, 'FORBIDDEN', 'Anda tidak berhak melakukan aksi ini'));
    }
    req.permissions = owned;
    next();
  } catch (err) {
    next(err);
  }
};

/** Cukup punya SALAH SATU izin yang disebut (misalnya GET /machines untuk layar Andon). */
export const authorizeAny = (...anyOf) => async (req, res, next) => {
  try {
    const owned = await permissionRepo.findByRoleName(req.user.role);
    if (!anyOf.some((permission) => owned.has(permission))) {
      return next(new AppError(403, 'FORBIDDEN', 'Anda tidak berhak melakukan aksi ini'));
    }
    req.permissions = owned;
    next();
  } catch (err) {
    next(err);
  }
};

export default authorize;
