import { createHash } from 'node:crypto';
import { CAMPOS_CIFRADOS } from '../utils/cifrado.js';

// Bitácora de auditoría (tabla `auditoria`, ver db/database.js). Los controladores
// llaman a registrarAuditoria() DENTRO de la misma transacción que la mutación: si
// la mutación se revierte, el evento también, y si el evento no se puede escribir,
// la mutación no se confirma. Así no hay cambios al padrón sin su registro.
//
// Cadena de integridad: hash = SHA-256(hash_anterior + contenido del evento). El
// último hash vive en auditoria_cadena (una fila), que se bloquea con FOR UPDATE:
// dos transacciones simultáneas se encadenan una detrás de otra, nunca en paralelo.

export const ACCIONES = ['ALTA', 'EDICION', 'BAJA', 'REACTIVACION', 'ELIMINACION', 'CARGA'];
export const HASH_INICIAL = '0'.repeat(64);

// Los datos cifrados en reposo tampoco se copian en claro a la bitácora: solo
// consta que cambiaron.
const PROTEGIDO = '[dato protegido]';

export function fechaLocal(d = new Date()) {
  const p = (v, n = 2) => String(v).padStart(n, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** Quién y desde dónde, a partir de la petición autenticada (req.user viene del JWT). */
export function actorDe(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;
  return { usuarioId: req.user?.id ?? null, ip };
}

/** Contenido exacto que se encadena: cualquier cambio en un campo cambia el hash. */
export function calcularHash(e) {
  const contenido = JSON.stringify([e.hash_anterior, e.usuario_id, e.accion, e.tabla_afectada, e.registro_id, e.ip, e.detalles, e.fecha]);
  return createHash('sha256').update(contenido).digest('hex');
}

const normalizar = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()))) return String(Number(v));
  return String(v).trim();
};

/**
 * Diferencias entre dos versiones de una fila (columnas en claro). Solo los campos
 * de `campos` que cambiaron: { campo: { antes, despues } }; los cifrados se ocultan.
 */
export function diferencias(antes, despues, campos) {
  const cambios = {};
  for (const campo of campos) {
    if (!(campo in despues)) continue;
    const a = normalizar(antes?.[campo]);
    const d = normalizar(despues[campo]);
    if (a === d) continue;
    cambios[campo] = CAMPOS_CIFRADOS.includes(campo)
      ? { antes: a === null ? null : PROTEGIDO, despues: d === null ? null : PROTEGIDO, protegido: true }
      : { antes: a, despues: d };
  }
  return cambios;
}

/** Nombre corto para identificar al alumno en la bitácora (nunca la CURP). */
export function referenciaBeneficiario(b) {
  return [b?.nombre, b?.apellido_paterno, b?.apellido_materno].filter(Boolean).join(' ') || null;
}

/**
 * Inserta un evento encadenado. `conn` debe tener una transacción abierta.
 * @param evento { accion, tabla, registroId, detalles }
 */
export async function registrarAuditoria(conn, actor, { accion, tabla, registroId = null, detalles = null }) {
  if (!ACCIONES.includes(accion)) throw new Error(`Acción de auditoría no válida: ${accion}`);
  const [[cadena]] = await conn.query('SELECT ultimo_hash FROM auditoria_cadena WHERE id = 1 FOR UPDATE');
  const evento = {
    usuario_id: actor?.usuarioId ?? null,
    accion,
    tabla_afectada: tabla,
    registro_id: registroId === null || registroId === undefined ? null : String(registroId),
    ip: actor?.ip ?? null,
    detalles: detalles ? JSON.stringify(detalles) : null,
    fecha: fechaLocal(),
    hash_anterior: cadena?.ultimo_hash || HASH_INICIAL,
  };
  evento.hash = calcularHash(evento);
  const columnas = Object.keys(evento);
  await conn.query(`INSERT INTO auditoria (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`, columnas.map((c) => evento[c]));
  await conn.query('UPDATE auditoria_cadena SET ultimo_hash = ? WHERE id = 1', [evento.hash]);
  return evento.hash;
}

/** Abre una transacción solo para el evento (para mutaciones que no tenían una). */
export async function enTransaccion(pool, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await fn(conn);
    await conn.commit();
    return resultado;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
