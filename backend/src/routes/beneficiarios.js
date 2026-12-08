import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { subirDocumento } from '../middleware/subirDocumento.js';
import * as ctrl from '../controllers/beneficiariosController.js';
import * as docs from '../controllers/documentosController.js';
import { registrarDesdePdf } from '../controllers/registroPdfController.js';
import { editarFicha, registrarManual } from '../controllers/registroManualController.js';
import { buscar, opciones } from '../controllers/busquedaController.js';
import * as exportar from '../controllers/exportacionesController.js';

const router = Router();
router.use(requireAuth);

router.get('/', asyncHandler(ctrl.list));
// Búsqueda Avanzada (antes de '/:id' para que no se lea "busqueda" como un id).
router.get('/busqueda', asyncHandler(buscar));
router.get('/busqueda/opciones', asyncHandler(opciones));
// Exportación real a PDF / XLSX (emitida con folio y SHA-256): listado y Búsqueda Avanzada.
router.post('/exportar', asyncHandler(exportar.beneficiarios));
router.post('/busqueda/exportar', asyncHandler(exportar.busqueda));
router.get('/:id', asyncHandler(ctrl.get));
router.get('/:id/casos', asyncHandler(ctrl.casosDeBeneficiario));
router.get('/:id/documentos', asyncHandler(docs.listarDeBeneficiario));
// requireRole va antes de multer: un Consultor recibe 403 sin que el archivo se procese.
router.post('/:id/documentos', requireRole('admin', 'operador'), subirDocumento, asyncHandler(docs.subirABeneficiario));
router.post('/', requireRole('admin', 'operador'), asyncHandler(ctrl.create));
// Alta/actualización del beneficiario a partir del Formato de Registro en PDF + anexo en documentos.
router.post('/registro-pdf', requireRole('admin', 'operador'), subirDocumento, asyncHandler(registrarDesdePdf));
// Alta/edición desde el modal de Beneficiarios con la misma ficha y validación que el registro por PDF.
router.post('/registro-manual', requireRole('admin', 'operador'), asyncHandler(registrarManual));
router.put('/:id/ficha', requireRole('admin', 'operador'), asyncHandler(editarFicha));
router.put('/:id', requireRole('admin', 'operador'), asyncHandler(ctrl.update));
router.delete('/:id', requireRole('admin', 'operador'), asyncHandler(ctrl.remove));

export default router;
