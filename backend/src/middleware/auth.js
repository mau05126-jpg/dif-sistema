import jwt from 'jsonwebtoken';
import pool from '../db/database.js';
import { JWT_SECRET } from '../utils/config.js';

// Rutas que una cuenta con contraseña temporal puede usar antes de cambiarla.
const PERMITIDAS_CON_TEMPORAL = new Set(['/api/auth/me', '/api/auth/cambiar-password']);

// Verifica el JWT y vuelve a leer la cuenta en cada petición: así una cuenta
// desactivada, con rol cambiado o con contraseña restablecida pierde el acceso al
// instante, sin esperar a que el token expire. `sv` (sesion_version) en el token
// debe coincidir con la de la base; el Administrador la sube al desactivar, cambiar
// el rol o restablecer la contraseña, y eso invalida los tokens ya emitidos.
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'No autorizado' });
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Token invalido o expirado' });
  }

  try {
    const [[cuenta]] = await pool.query(
      'SELECT id, nombre, email, rol, activo, sesion_version, debe_cambiar_password FROM usuarios WHERE id = ?',
      [payload.id]
    );
    if (!cuenta || !cuenta.activo || cuenta.sesion_version !== (payload.sv ?? 0)) {
      return res.status(401).json({ error: 'La sesión ya no es válida. Inicie sesión de nuevo.' });
    }
    if (cuenta.debe_cambiar_password && !PERMITIDAS_CON_TEMPORAL.has(req.originalUrl.split('?')[0])) {
      return res.status(403).json({ error: 'Debe cambiar su contraseña temporal antes de continuar.', codigo: 'CAMBIO_PASSWORD' });
    }
    req.user = {
      id: cuenta.id,
      nombre: cuenta.nombre,
      email: cuenta.email,
      rol: cuenta.rol,
      debeCambiarPassword: Boolean(cuenta.debe_cambiar_password),
    };
    next();
  } catch (err) {
    next(err);
  }
}
