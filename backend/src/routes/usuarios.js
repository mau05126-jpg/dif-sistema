import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { actualizar, cambiarEstado, crear, listar, restablecerPassword } from '../controllers/usuariosController.js';

// Usuarios y Roles: exclusivo del Administrador (cada cambio queda en la auditoría).
const router = Router();
router.use(requireAuth, requireRole('admin'));

router.get('/', asyncHandler(listar));
router.post('/', asyncHandler(crear));
router.put('/:id', asyncHandler(actualizar));
router.patch('/:id/estado', asyncHandler(cambiarEstado));
router.post('/:id/restablecer-password', asyncHandler(restablecerPassword));

export default router;
