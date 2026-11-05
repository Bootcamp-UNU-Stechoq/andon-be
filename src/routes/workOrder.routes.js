import { Router } from 'express';
import * as c from '../controllers/workOrder.controller.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/helpers.js';

// P5 baru membaca work order. Buat dan setujui menyusul di pertemuan berikutnya.
const router = Router();

router.get('/', authenticate, authorize('workorder:read'), asyncHandler(c.list));
router.get('/:id', authenticate, authorize('workorder:read'), asyncHandler(c.get));

export default router;
