import { Router } from 'express';
import * as c from '../controllers/monthlyPlan.controller.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import uploadSingle from '../middleware/upload.js';
import { asyncHandler } from '../utils/helpers.js';

// Rencana bulanan dibuat perencana (Supervisor, Admin): izin workorder:write.
// Berkas dibaca SETELAH izin diperiksa, supaya pengguna tanpa izin tidak bisa
// membuat server membaca berkas besar.
const router = Router();
const canPlan = [authenticate, authorize('workorder:write')];

router.get('/', ...canPlan, asyncHandler(c.list));
router.get('/template', ...canPlan, asyncHandler(c.template));
router.post('/preview', ...canPlan, uploadSingle('file'), asyncHandler(c.preview));
router.post('/commit', ...canPlan, uploadSingle('file'), asyncHandler(c.commit));

export default router;
