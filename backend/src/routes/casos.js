import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import * as ctrl from '../controllers/casosController.js';

const router = Router();
router.use(requireAuth);

router.get('/', asyncHandler(ctrl.list));
router.get('/:id', asyncHandler(ctrl.get));
router.post('/', requireRole('admin', 'operador'), asyncHandler(ctrl.create));
router.put('/:id', requireRole('admin', 'operador'), asyncHandler(ctrl.update));
router.delete('/:id', requireRole('admin', 'operador'), asyncHandler(ctrl.remove));
router.post('/:id/notas', requireRole('admin', 'operador'), asyncHandler(ctrl.addNota));

export default router;
