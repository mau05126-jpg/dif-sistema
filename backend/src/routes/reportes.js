import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { catalogo, datos, descargar, emitidos, generar } from '../controllers/reportesController.js';

// Reportes Oficiales. Emitir un reporte solo lee el padrón (no modifica beneficiarios
// ni escuelas), así que está disponible para los tres roles, Consultor incluido;
// cada emisión queda registrada con su autor en reportes_emitidos.
const router = Router();
router.use(requireAuth);

router.get('/', asyncHandler(catalogo));
router.get('/emitidos', asyncHandler(emitidos));
router.get('/emitidos/:id/archivo', asyncHandler(descargar));
router.get('/:tipo/datos', asyncHandler(datos));
router.post('/:tipo', asyncHandler(generar));

export default router;
