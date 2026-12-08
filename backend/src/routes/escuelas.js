import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { subirDocumento } from '../middleware/subirDocumento.js';
import { actualizar, alumnos, crear, eliminar, list } from '../controllers/escuelasController.js';
import { listarDeEscuela, subirAEscuela } from '../controllers/documentosController.js';
import * as exportar from '../controllers/exportacionesController.js';

const router = Router();
router.use(requireAuth);

// Catálogo: lectura para cualquier rol con sesión.
router.get('/', asyncHandler(list));
// Exportación del catálogo a PDF / XLSX (todos los roles; queda en reportes emitidos).
router.post('/exportar', asyncHandler(exportar.escuelas));
// Alta y edición del catálogo: Admin y Operador (cada cambio queda en la auditoría).
router.post('/', requireRole('admin', 'operador'), asyncHandler(crear));
router.put('/:cct', requireRole('admin', 'operador'), asyncHandler(actualizar));
// Eliminar: solo Administrador y solo un plantel sin alumnos ni documentos (409 si los tiene).
router.delete('/:cct', requireRole('admin'), asyncHandler(eliminar));

// Repositorio digital del plantel. Ver: todos los roles; subir: Admin y Operador
// (requireRole antes de multer: un Consultor recibe 403 sin que el archivo se procese).
// Ver, descargar y quitar un documento concreto: /api/documentos/:id (routes/documentos.js).
// Desglose del plantel: alumnos activos del CCT con el estado de su expediente por ciclo.
router.get('/:cct/alumnos', asyncHandler(alumnos));
router.post('/:cct/alumnos/exportar', asyncHandler(exportar.alumnosPlantel));
router.get('/:cct/documentos', asyncHandler(listarDeEscuela));
router.post('/:cct/documentos', requireRole('admin', 'operador'), subirDocumento, asyncHandler(subirAEscuela));

export default router;
