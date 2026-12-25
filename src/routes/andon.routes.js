import { Router } from 'express';
import * as overviewService from '../services/overview.service.js';
import authenticate from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';

// Papan seluruh mesin lewat REST. Layar yang ingin perubahan seketika memakai
// `overview:subscribe` di namespace /andon; bentuk barisnya sama.
const router = Router();

router.get('/overview', authenticate, authorize('andon:read'), asyncHandler(async (req, res) => {
  sendSuccess(res, await overviewService.list(), { meta: { serverTime: new Date().toISOString() } });
}));

export default router;
