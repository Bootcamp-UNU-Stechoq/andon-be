import { Router } from 'express';
import * as healthService from '../services/health.service.js';
import { asyncHandler } from '../utils/helpers.js';

// /health dan /ready (P11) di akar, bukan di /api/v1: dipanggil host dan
// monitor, bukan FE. Tanpa login, dan tidak membuka data apa pun selain
// status. Bentuk respons sama dengan API lain: { data }.
const router = Router();

router.get('/health', (req, res) => {
  res.json({ data: { status: 'ok', time: new Date().toISOString() } });
});

router.get('/ready', asyncHandler(async (req, res) => {
  const { healthy, body } = await healthService.readiness();
  res.status(healthy ? 200 : 503).json({ data: body });
}));

export default router;
