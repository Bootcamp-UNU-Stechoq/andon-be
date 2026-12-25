import { Router } from 'express';
import * as dashboardService from '../services/dashboard.service.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';

const router = Router();

router.get('/', authenticate, authorize('analytics:read'), asyncHandler(async (req, res) => {
  sendSuccess(res, await dashboardService.summary(), { meta: { generatedAt: new Date().toISOString() } });
}));

export default router;
