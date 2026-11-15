import { tmpdir } from 'node:os';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/requireRole.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { estadoCarga, iniciarCarga } from '../controllers/importPadronController.js';

// Carga del padrón desde Excel. Tres capas de protección, todas en el servidor:
//   1. ENABLE_TEST_IMPORT=true en backend/.env; si no, la ruta responde 404.
//   2. requireAuth: JWT válido.
//   3. requireRole('admin'): solo Administrador (Operador/Consultor -> 403).
// Que el frontend no muestre la pantalla en el menú es solo cosmético.

const upload = multer({
  // A disco temporal (no a memoria) para que el lector en streaming lo recorra
  // sin cargarlo completo; el controlador borra el archivo al terminar.
  storage: multer.diskStorage({ destination: tmpdir() }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /\.(xlsx|xlsm)$/i.test(file.originalname)),
});

// Traduce los errores de multer (archivo muy grande, campo inesperado) a un 400
// legible en lugar del 500 genérico del errorHandler.
function subirArchivo(req, res, next) {
  upload.single('archivo')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      const error = err.code === 'LIMIT_FILE_SIZE' ? 'El archivo excede el límite de 25 MB' : 'Archivo no válido';
      return res.status(400).json({ error });
    }
    next(err);
  });
}

const router = Router();

router.use((req, res, next) =>
  process.env.ENABLE_TEST_IMPORT === 'true' ? next() : res.status(404).json({ error: 'Recurso no encontrado' })
);
router.use(requireAuth, requireRole('admin'));

router.post('/', subirArchivo, asyncHandler(iniciarCarga));
router.get('/:jobId', estadoCarga);

export default router;
