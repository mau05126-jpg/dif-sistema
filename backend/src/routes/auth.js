import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { cambiarPassword, login, me } from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';

const router = Router();

// Contra fuerza bruta: 10 intentos fallidos por IP cada 15 minutos (los
// inicios de sesión correctos no cuentan).
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Espere 15 minutos e intente de nuevo.' },
});

router.post('/login', limiteLogin, asyncHandler(login));
router.get('/me', requireAuth, asyncHandler(me));
// Mismo límite que el login: también comprueba una contraseña.
router.post('/cambiar-password', limiteLogin, requireAuth, asyncHandler(cambiarPassword));

export default router;
