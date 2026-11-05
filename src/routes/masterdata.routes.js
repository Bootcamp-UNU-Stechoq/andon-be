import { Router } from 'express';
import crudController from '../controllers/crud.controller.js';
import authenticate from '../middleware/authenticate.js';
import { authorize, authorizeAny } from '../middleware/authorize.js';
import { AppError, asyncHandler } from '../utils/helpers.js';
import {
  shiftService, machineService, itemService, abnormalityService,
  productionSetupService, defectService, roleService, userService,
} from '../services/masterdata.service.js';

// Satu fungsi pembuat router untuk semua masterdata.
// Urutan middleware: authenticate → authorize → controller.
// Validasi body ada di service, karena PATCH memvalidasi gabungan data lama + baru.
function masterdataRouter(service, { readPermissions = ['masterdata:read'] } = {}) {
  const c = crudController(service);
  const router = Router();
  const canRead = authorizeAny(...readPermissions);
  const canWrite = authorize('masterdata:write');

  router.get('/', authenticate, canRead, asyncHandler(c.list));
  router.get('/:id', authenticate, canRead, asyncHandler(c.get));
  router.post('/', authenticate, canWrite, asyncHandler(c.create));
  router.patch('/:id', authenticate, canWrite, asyncHandler(c.update));
  // Masterdata tidak dihapus karena dirujuk data lama; nonaktifkan dengan PATCH
  router.delete('/:id', authenticate, (req, res, next) => next(new AppError(405, 'METHOD_NOT_ALLOWED',
    'Data tidak dihapus. Nonaktifkan dengan PATCH { "isActive": false }')));
  return router;
}

const router = Router();
router.use('/shifts', masterdataRouter(shiftService));
// Layar Andon (peran Display) perlu daftar mesin untuk memilih layar
router.use('/machines', masterdataRouter(machineService, { readPermissions: ['masterdata:read', 'andon:read'] }));
router.use('/items', masterdataRouter(itemService));
router.use('/abnormalities', masterdataRouter(abnormalityService));
router.use('/production-setups', masterdataRouter(productionSetupService));
router.use('/defects', masterdataRouter(defectService));
router.use('/roles', masterdataRouter(roleService));
// Daftar pengguna berisi email dan NIK semua orang, jadi tidak cukup masterdata:read
router.use('/users', masterdataRouter(userService, { readPermissions: ['user:read'] }));

export default router;
