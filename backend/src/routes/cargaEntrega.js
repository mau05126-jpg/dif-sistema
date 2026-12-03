import { tmpdir } from 'node:os';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { aplicarAnalisis, crearAnalisis, descartarAnalisis, listarCargas, verAnalisis } from '../controllers/cargaEntregaController.js';

// Carga de entregas del padrón con vista previa. Solo Administrador.
const upload = multer({
  storage: multer.diskStorage({ destination: tmpdir() }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /\.(xlsx|xlsm)$/i.test(file.originalname)),
});

function subirArchivo(req, res, next) {
  upload.single('archivo')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo excede el límite de 25 MB' : 'Archivo no válido' });
    }
    next(err);
  });
}

const router = Router();
router.use(requireAuth, requireRole('admin'));

router.get('/', asyncHandler(listarCargas));
router.post('/analisis', subirArchivo, asyncHandler(crearAnalisis));
router.get('/analisis/:id', verAnalisis);
router.post('/analisis/:id/aplicar', asyncHandler(aplicarAnalisis));
router.delete('/analisis/:id', descartarAnalisis);

export default router;
