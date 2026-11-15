import bcrypt from 'bcryptjs';
import pool, { BCRYPT_COSTO } from '../db/database.js';
import { actorDe, diferencias, enTransaccion, registrarAuditoria } from '../services/auditoria.js';
import { generarTemporal } from '../utils/contrasenas.js';

// Gestión de cuentas del sistema (pantalla Usuarios y Roles, solo Administrador).
// Reglas:
//  - Las cuentas no se eliminan: se desactivan (la auditoría las referencia).
//  - El Administrador no puede desactivarse ni quitarse el rol a sí mismo, y nunca
//    puede quedar el sistema sin un Administrador activo.
//  - Las contraseñas las genera el servidor (temporales); se muestran una sola vez
//    y el usuario debe cambiarla al entrar. Nunca se guardan en la auditoría.
//  - Desactivar, cambiar el rol o restablecer la contraseña sube sesion_version,
//    que cierra al instante las sesiones abiertas de esa cuenta (ver middleware/auth.js).

export const ROLES = ['admin', 'operador', 'consultor'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAMPOS = ['nombre', 'cargo', 'email', 'rol'];
const ETIQUETAS = { nombre: 'El nombre', cargo: 'El cargo', email: 'El correo', rol: 'El rol' };

const COLUMNAS_PUBLICAS = 'id, nombre, cargo, email, rol, activo, debe_cambiar_password, ultimo_acceso, creado_en';
const publico = (u) => u && { ...u, activo: Boolean(u.activo), debe_cambiar_password: Boolean(u.debe_cambiar_password) };

function normalizar(cuerpo, { parcial = false } = {}) {
  const datos = {};
  const errores = [];
  for (const campo of CAMPOS) {
    if (parcial && !(campo in cuerpo)) continue;
    let valor = String(cuerpo[campo] ?? '').trim().replace(/\s+/g, ' ');
    if (campo === 'email') valor = valor.toLowerCase();
    if (!valor) {
      if (campo === 'cargo') datos.cargo = null;
      else errores.push(`${campo}: Falta capturar ${ETIQUETAS[campo].toLowerCase()}`);
      continue;
    }
    if (campo === 'email' && !EMAIL_RE.test(valor)) errores.push('email: El correo no tiene un formato válido');
    else if (campo === 'rol' && !ROLES.includes(valor)) errores.push('rol: El rol debe ser admin, operador o consultor');
    else if (valor.length > (campo === 'cargo' ? 150 : 255)) errores.push(`${campo}: ${ETIQUETAS[campo]} es demasiado largo`);
    datos[campo] = valor;
  }
  return { datos, errores };
}

const errorValidacion = (res, errores) => res.status(422).json({ error: errores[0].replace(/^\w+: /, ''), errores });
const correoDuplicado = (res, email) => res.status(409).json({ error: `Ya existe una cuenta con el correo ${email}` });

// Administradores activos distintos de `id`, bloqueados hasta el fin de la transacción
// para que dos cambios simultáneos no dejen el sistema sin Administrador.
async function otrosAdminsActivos(conn, id) {
  const [filas] = await conn.query("SELECT id FROM usuarios WHERE rol = 'admin' AND activo = 1 AND id <> ? FOR UPDATE", [id]);
  return filas.length;
}

async function usuarioPorId(id) {
  const [[fila]] = await pool.query(`SELECT ${COLUMNAS_PUBLICAS} FROM usuarios WHERE id = ?`, [id]);
  return publico(fila);
}

// GET /api/usuarios
export async function listar(req, res) {
  const [filas] = await pool.query(`SELECT ${COLUMNAS_PUBLICAS} FROM usuarios ORDER BY activo DESC, nombre`);
  res.json(filas.map(publico));
}

// POST /api/usuarios { nombre, cargo, email, rol } → { usuario, passwordTemporal }
export async function crear(req, res) {
  const { datos, errores } = normalizar(req.body || {});
  if (errores.length) return errorValidacion(res, errores);

  const passwordTemporal = generarTemporal();
  const hash = await bcrypt.hash(passwordTemporal, BCRYPT_COSTO);
  let id;
  try {
    id = await enTransaccion(pool, async (conn) => {
      const [r] = await conn.query(
        'INSERT INTO usuarios (nombre, cargo, email, rol, password_hash, activo, debe_cambiar_password) VALUES (?, ?, ?, ?, ?, 1, 1)',
        [datos.nombre, datos.cargo, datos.email, datos.rol, hash]
      );
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'ALTA',
        tabla: 'usuarios',
        registroId: r.insertId,
        detalles: { referencia: datos.nombre, origen: 'alta_usuario', cambios: diferencias({}, datos, CAMPOS) },
      });
      return r.insertId;
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return correoDuplicado(res, datos.email);
    throw err;
  }
  res.status(201).json({ usuario: await usuarioPorId(id), passwordTemporal });
}

// PUT /api/usuarios/:id { nombre?, cargo?, email?, rol? }
export async function actualizar(req, res) {
  const id = Number(req.params.id);
  const { datos, errores } = normalizar(req.body || {}, { parcial: true });
  if (errores.length) return errorValidacion(res, errores);

  let resultado;
  try {
    resultado = await enTransaccion(pool, async (conn) => {
      const [[anterior]] = await conn.query('SELECT * FROM usuarios WHERE id = ? FOR UPDATE', [id]);
      if (!anterior) return { status: 404 };
      const cambios = diferencias(anterior, datos, CAMPOS);
      if (!Object.keys(cambios).length) return {};

      if (cambios.rol && anterior.rol === 'admin') {
        if (id === req.user.id) return { status: 409, error: 'No puede quitarse a sí mismo el rol de Administrador' };
        if (anterior.activo && !(await otrosAdminsActivos(conn, id))) {
          return { status: 409, error: 'Debe quedar al menos un Administrador activo' };
        }
      }
      const campos = Object.keys(cambios);
      // Un cambio de rol cierra las sesiones abiertas: el nuevo rol aplica desde el siguiente inicio.
      await conn.query(
        `UPDATE usuarios SET ${campos.map((c) => `${c} = ?`).join(', ')}${cambios.rol ? ', sesion_version = sesion_version + 1' : ''} WHERE id = ?`,
        [...campos.map((c) => datos[c]), id]
      );
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'EDICION',
        tabla: 'usuarios',
        registroId: id,
        detalles: { referencia: datos.nombre || anterior.nombre, origen: 'edicion_usuario', cambios },
      });
      return {};
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return correoDuplicado(res, datos.email);
    throw err;
  }
  if (resultado.status === 404) return res.status(404).json({ error: 'La cuenta no existe' });
  if (resultado.status) return res.status(resultado.status).json({ error: resultado.error });
  res.json(await usuarioPorId(id));
}

// PATCH /api/usuarios/:id/estado { activo: boolean }
export async function cambiarEstado(req, res) {
  const id = Number(req.params.id);
  if (typeof req.body?.activo !== 'boolean') return res.status(400).json({ error: 'activo: use true o false' });
  const activo = req.body.activo;

  const resultado = await enTransaccion(pool, async (conn) => {
    const [[cuenta]] = await conn.query('SELECT * FROM usuarios WHERE id = ? FOR UPDATE', [id]);
    if (!cuenta) return { status: 404, error: 'La cuenta no existe' };
    if (Boolean(cuenta.activo) === activo) return {};
    if (!activo) {
      if (id === req.user.id) return { status: 409, error: 'No puede desactivar su propia cuenta' };
      if (cuenta.rol === 'admin' && !(await otrosAdminsActivos(conn, id))) {
        return { status: 409, error: 'Debe quedar al menos un Administrador activo' };
      }
    }
    await conn.query(`UPDATE usuarios SET activo = ?${activo ? '' : ', sesion_version = sesion_version + 1'} WHERE id = ?`, [activo ? 1 : 0, id]);
    await registrarAuditoria(conn, actorDe(req), {
      accion: activo ? 'REACTIVACION' : 'BAJA',
      tabla: 'usuarios',
      registroId: id,
      detalles: { referencia: cuenta.nombre, origen: activo ? 'reactivacion_usuario' : 'baja_usuario', cambios: { activo: { antes: !activo, despues: activo } } },
    });
    return {};
  });
  if (resultado.status) return res.status(resultado.status).json({ error: resultado.error });
  res.json(await usuarioPorId(id));
}

// POST /api/usuarios/:id/restablecer-password → { usuario, passwordTemporal }
export async function restablecerPassword(req, res) {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(409).json({ error: 'Para cambiar su propia contraseña use "Cambiar contraseña" en su perfil' });
  }
  const passwordTemporal = generarTemporal();
  const hash = await bcrypt.hash(passwordTemporal, BCRYPT_COSTO);
  const resultado = await enTransaccion(pool, async (conn) => {
    const [[cuenta]] = await conn.query('SELECT id, nombre FROM usuarios WHERE id = ? FOR UPDATE', [id]);
    if (!cuenta) return null;
    await conn.query(
      'UPDATE usuarios SET password_hash = ?, debe_cambiar_password = 1, sesion_version = sesion_version + 1 WHERE id = ?',
      [hash, id]
    );
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'EDICION',
      tabla: 'usuarios',
      registroId: id,
      detalles: { referencia: cuenta.nombre, origen: 'restablecer_contrasena' },
    });
    return cuenta;
  });
  if (!resultado) return res.status(404).json({ error: 'La cuenta no existe' });
  res.json({ usuario: await usuarioPorId(id), passwordTemporal });
}
