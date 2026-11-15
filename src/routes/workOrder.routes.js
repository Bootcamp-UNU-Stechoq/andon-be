import { Router } from 'express';
import * as c from '../controllers/workOrder.controller.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { WO_ACTIONS } from '../constants.js';
import { asyncHandler } from '../utils/helpers.js';

const router = Router();

router.get('/', authenticate, authorize('workorder:read'), asyncHandler(c.list));
router.post('/', authenticate, authorize('workorder:write'), asyncHandler(c.create));
// Sebelum /:id agar "generate" tidak dibaca sebagai id
router.post('/generate', authenticate, authorize('workorder:write'), asyncHandler(c.generate));
router.get('/:id', authenticate, authorize('workorder:read'), asyncHandler(c.get));

// POST /work-orders/:id/submit|approve|reject|cancel, izin per aksi dari WO_ACTIONS.
// workorder:read juga diperlukan karena WO dicari lewat filter baris yang sama.
for (const [action, { permission }] of Object.entries(WO_ACTIONS)) {
  router.post(`/:id/${action}`, authenticate, authorize('workorder:read', permission), asyncHandler(c.transition(action)));
}

export default router;
