import multer from 'multer';

export const TAMANO_MAXIMO_MB = 10;

// En memoria (máx. 10 MB) para poder revisar la firma del contenido y calcular
// el SHA-256 antes de escribir nada en disco.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TAMANO_MAXIMO_MB * 1024 * 1024, files: 1, fields: 5 },
});

// Un solo archivo en el campo "archivo". Traduce los errores de multer a un
// 400 legible en lugar del 500 genérico.
export function subirDocumento(req, res, next) {
  upload.single('archivo')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      const error =
        err.code === 'LIMIT_FILE_SIZE' ? `El archivo excede el límite de ${TAMANO_MAXIMO_MB} MB` : 'Archivo no válido';
      return res.status(400).json({ error });
    }
    next(err);
  });
}
