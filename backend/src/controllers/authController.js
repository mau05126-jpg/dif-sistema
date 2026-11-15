import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool, { BCRYPT_COSTO } from '../db/database.js';
import { actorDe, enTransaccion, fechaLocal, registrarAuditoria } from '../services/auditoria.js';
import { JWT_SECRET } from '../utils/config.js';
import { problemaDeContrasena } from '../utils/contrasenas.js';

// `sv` (sesion_version) liga el token a la versión vigente de la cuenta: requireAuth
// lo compara con la base y rechaza los tokens emitidos antes de un cambio.
function emitirSesion(cuenta) {
  const user = {
    id: cuenta.id,
    nombre: cuenta.nombre,
    email: cuenta.email,
    rol: cuenta.rol,
    debeCambiarPassword: Boolean(cuenta.debe_cambiar_password),
  };
  const token = jwt.sign({ id: cuenta.id, nombre: cuenta.nombre, email: cuenta.email, rol: cuenta.rol, sv: cuenta.sesion_version }, JWT_SECRET, {
    expiresIn: '8h',
  });
  return { token, user };
}

export async function login(req, res) {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ error: 'Correo y contrasena son requeridos' });
  }

  const [rows] = await pool.query('SELECT * FROM usuarios WHERE email = ?', [String(email).trim()]);
  const user = rows[0];

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Credenciales invalidas' });
  }
  // Solo se revela que la cuenta está desactivada a quien ya probó conocer la contraseña.
  if (!user.activo) {
    return res.status(403).json({ error: 'La cuenta está desactivada. Contacte al Administrador del sistema.' });
  }

  await pool.query('UPDATE usuarios SET ultimo_acceso = ? WHERE id = ?', [fechaLocal(), user.id]);
  res.json(emitirSesion(user));
}

export async function me(req, res) {
  res.json({ user: req.user });
}

// POST /api/auth/cambiar-password { actual, nueva }
// El propio usuario reemplaza su contraseña (obligatorio si es temporal). Sube
// sesion_version para cerrar sus otras sesiones y devuelve un token nuevo.
export async function cambiarPassword(req, res) {
  const { actual, nueva } = req.body || {};
  if (!actual || !nueva) return res.status(400).json({ error: 'Capture la contraseña actual y la nueva' });
  const problema = problemaDeContrasena(nueva);
  if (problema) return res.status(422).json({ error: `La nueva contraseña no es válida: ${problema.toLowerCase()}` });
  if (nueva === actual) return res.status(422).json({ error: 'La nueva contraseña debe ser distinta de la actual' });

  const [[cuenta]] = await pool.query('SELECT password_hash FROM usuarios WHERE id = ?', [req.user.id]);
  if (!cuenta || !(await bcrypt.compare(actual, cuenta.password_hash))) {
    return res.status(422).json({ error: 'La contraseña actual no es correcta' });
  }

  const hash = await bcrypt.hash(nueva, BCRYPT_COSTO);
  const actualizada = await enTransaccion(pool, async (conn) => {
    await conn.query(
      'UPDATE usuarios SET password_hash = ?, debe_cambiar_password = 0, sesion_version = sesion_version + 1 WHERE id = ?',
      [hash, req.user.id]
    );
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'EDICION',
      tabla: 'usuarios',
      registroId: req.user.id,
      detalles: { referencia: req.user.nombre, origen: 'cambio_contrasena' },
    });
    const [[fila]] = await conn.query('SELECT * FROM usuarios WHERE id = ?', [req.user.id]);
    return fila;
  });
  res.json(emitirSesion(actualizada));
}
