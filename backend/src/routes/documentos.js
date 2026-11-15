import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { subirDocumento } from '../middleware/subirDocumento.js';
import { analizarDocumento, analizarRegistro, catalogo, descargar, eliminar } from '../controllers/documentosController.js';

// Operaciones sobre un documento ya existente. La lista y la subida cuelgan de
// su dueño: /api/beneficiarios/:id/documentos y /api/escuelas/:cct/documentos.
const router = Router();
router.use(requireAuth);

// Catálogo único de tipos de documento (Expediente Integral + evidencias de plantel + categorías retiradas).
router.get('/catalogo', catalogo);

// Análisis del Formato de Registro (solo lectura, no guarda nada). Es un paso de
// captura, así que queda para Admin y Operador; requireRole va antes de multer.
router.post('/analizar-registro', requireRole('admin', 'operador'), subirDocumento, asyncHandler(analizarRegistro));
router.get('/:id/analisis', requireRole('admin', 'operador'), asyncHandler(analizarDocumento));

router.get('/:id/archivo', asyncHandler(descargar));
router.delete('/:id', requireRole('admin', 'operador'), asyncHandler(eliminar));

export default router;
