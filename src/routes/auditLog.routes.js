import { Router } from 'express';
import * as auditService from '../services/audit.service.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';

const router = Router();

router.get('/', authenticate, authorize('audit:read'), asyncHandler(async (req, res) => {
  const { rows, meta } = await auditService.list(req.query);
  sendSuccess(res, rows, { meta });
}));

export default router;
