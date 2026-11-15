import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { listar, verificar } from '../controllers/auditoriaController.js';

// Bitácora de auditoría: solo lectura y solo Administrador. No hay rutas de
// escritura: los eventos los registran los propios controladores de mutación.
const router = Router();
router.use(requireAuth, requireRole('admin'));

router.get('/', asyncHandler(listar));
router.get('/verificar', asyncHandler(verificar));

export default router;
