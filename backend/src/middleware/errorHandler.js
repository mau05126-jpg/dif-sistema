export function notFound(req, res) {
  res.status(404).json({ error: 'Recurso no encontrado' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  console.error(err);

  // MySQL duplicate-key errors that a controller didn't already translate
  // into a friendlier 409 still get a sane response instead of a raw 500.
  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'El registro ya existe (valor duplicado)' });
  }

  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Error interno del servidor' });
}

// Express 4 does not catch rejected promises from async route handlers on
// its own — an unhandled rejection there just hangs the request. Wrapping
// every controller with this forwards the rejection to errorHandler.
export function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
