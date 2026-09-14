import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { stats } from '../controllers/dashboardController.js';

const router = Router();
router.get('/stats', requireAuth, asyncHandler(stats));

export default router;
