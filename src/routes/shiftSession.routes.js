import { Router } from 'express';
import * as c from '../controllers/shiftSession.controller.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler } from '../utils/helpers.js';

// Start dan finish shift serta input NG dari Playground. Shoot dan event
// `state` TIDAK lewat sini, tetapi lewat Socket.IO /production (src/realtime/production.js).
const router = Router();
const canOperate = [authenticate, authorize('production:operate')];

router.get('/', ...canOperate, asyncHandler(c.list));
router.post('/', ...canOperate, asyncHandler(c.start));
router.get('/:id', ...canOperate, asyncHandler(c.get));
router.post('/:id/finish', ...canOperate, asyncHandler(c.finish));
// P12: Supervisor mengakhiri shift yang lupa ditutup, di mesin mana pun
router.post('/:id/force-finish', authenticate, authorize('workorder:approve'), asyncHandler(c.forceFinish));
router.post('/:id/defects', ...canOperate, asyncHandler(c.reportDefect));

export default router;
