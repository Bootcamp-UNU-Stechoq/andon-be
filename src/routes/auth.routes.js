import { Router } from 'express';
import * as c from '../controllers/auth.controller.js';
import authenticate from '../middleware/authenticate.js';
import validate from '../middleware/validate.js';
import { loginSchema } from '../validators/index.js';
import { asyncHandler } from '../utils/helpers.js';

const router = Router();

router.post('/login', validate(loginSchema), asyncHandler(c.login));
router.post('/refresh', asyncHandler(c.refresh));
router.post('/logout', asyncHandler(c.logout));
router.get('/me', authenticate, asyncHandler(c.me));

export default router;
