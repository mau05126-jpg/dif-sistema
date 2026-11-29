export function notFound(req, res) {
  res.status(404).json({ error: 'Recurso no encontrado' });
}

// Errores de MySQL por un valor que no cabe o no es válido para la columna. Cada
// controlador valida antes de escribir; esto solo evita un 500 si algo se escapa.
const DATO_INVALIDO = new Set([
  'ER_DATA_TOO_LONG', 'ER_TRUNCATED_WRONG_VALUE', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
  'WARN_DATA_OUT_OF_RANGE', 'ER_WARN_DATA_OUT_OF_RANGE', 'ER_BAD_NULL_ERROR',
]);

const estadoDe = (err) =>
  err.code === 'ER_DUP_ENTRY' || err.code === 'ER_ROW_IS_REFERENCED_2' || err.sqlState === '45000' ? 409
  : err.code === 'ER_NO_REFERENCED_ROW_2' || DATO_INVALIDO.has(err.code) ? 422
  : err.status || err.statusCode || 500;

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  // Un 4xx es una respuesta esperada (validación, permisos): una línea basta. Un 5xx
  // es un fallo inesperado y se registra completo, con su pila.
  const status = estadoDe(err);
  if (status < 500) console.warn(`[dif] ${status} ${req.method} ${req.originalUrl.split('?')[0]}: ${err.code || err.message}`);
  else console.error(err);

  // MySQL duplicate-key errors that a controller didn't already translate
  // into a friendlier 409 still get a sane response instead of a raw 500.
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'El registro ya existe (valor duplicado)' });
  }
  // Integridad referencial: clave inexistente (p. ej. un CCT fuera del catálogo) o
  // borrado de un registro que otros usan (ON DELETE RESTRICT).
  if (err.code === 'ER_NO_REFERENCED_ROW_2') {
    return res.status(422).json({ error: 'El registro hace referencia a un dato que no existe (p. ej. un CCT fuera del catálogo)' });
  }
  if (err.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(409).json({ error: 'No se puede eliminar: otros registros dependen de él' });
  }
  // Triggers de la bitácora de auditoría (inmutable).
  if (err.sqlState === '45000') {
    return res.status(409).json({ error: err.sqlMessage || 'Operación no permitida' });
  }
  if (DATO_INVALIDO.has(err.code)) {
    return res.status(422).json({ error: 'Algún dato no es válido o excede el tamaño permitido' });
  }

  // Los 4xx los lanza el código a propósito con un mensaje para el usuario. Un 5xx
  // es un fallo inesperado: el detalle (SQL, rutas, pila) queda solo en el log.
  res.status(status).json({ error: status < 500 && err.message ? err.message : 'Error interno del servidor' });
}

// Express 4 does not catch rejected promises from async route handlers on
// its own — an unhandled rejection there just hangs the request. Wrapping
// every controller with this forwards the rejection to errorHandler.
export function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
