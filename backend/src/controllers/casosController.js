import { createHash } from 'node:crypto';
import pool from '../db/database.js';
import { actorDe, diferencias, enTransaccion, fechaLocal, registrarAuditoria } from '../services/auditoria.js';

// Catalogs offered by CasoForm/Casos; anything else is rejected with 422.
export const ESTADOS_CASO = ['abierto', 'en_proceso', 'cerrado'];
export const PRIORIDADES_CASO = ['baja', 'media', 'alta'];
export const TIPOS_APOYO = ['alimentario', 'medico', 'psicologico', 'legal', 'economico', 'educativo', 'otro'];

// Bitácora del seguimiento de casos: cada alta, modificación, cierre, reapertura,
// eliminación y nota se registra en la MISMA transacción que el cambio (ver
// services/auditoria.js). La bitácora es inmutable, así que el texto libre del caso
// (descripción y notas, que pueden traer datos sensibles del menor) no se copia en
// claro: queda su SHA-256, que permite comprobar después qué texto había.
const ORIGEN = 'seguimiento_caso';
const CAMPOS_CASO = ['tipo_apoyo', 'estado', 'prioridad', 'responsable', 'fecha_cierre'];
const TEXTO_LIBRE = '[texto libre]';
const sha256 = (texto) => createHash('sha256').update(texto).digest('hex');
const textoLibre = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v));

/** Cambios auditables entre dos versiones del caso (la descripción solo como huella). */
function cambiosCaso(antes, despues) {
  const cambios = diferencias(antes, despues, CAMPOS_CASO);
  const a = textoLibre(antes?.descripcion);
  const d = textoLibre(despues.descripcion);
  if (a !== d) {
    cambios.descripcion = {
      antes: a === null ? null : TEXTO_LIBRE,
      despues: d === null ? null : TEXTO_LIBRE,
      protegido: true,
      textoLibre: true,
      ...(d === null ? {} : { sha256: sha256(d) }),
    };
  }
  return cambios;
}

const detallesCaso = (caso, operacion) => ({
  referencia: `Caso #${caso.id} · ${caso.tipo_apoyo}`,
  origen: ORIGEN,
  operacion,
  beneficiario_id: caso.beneficiario_id,
});

// abierto/en_proceso -> cerrado es un cierre; cerrado -> otro estado, una reapertura.
function operacionDe(antes, despues) {
  if (antes.estado !== 'cerrado' && despues.estado === 'cerrado') return 'cierre';
  if (antes.estado === 'cerrado' && despues.estado !== 'cerrado') return 'reapertura';
  return 'modificacion';
}

const noEncontrado = (mensaje) => Object.assign(new Error(mensaje), { status: 404 });

function erroresCatalogo(c) {
  const errores = [];
  for (const [campo, catalogo] of [['estado', ESTADOS_CASO], ['prioridad', PRIORIDADES_CASO], ['tipo_apoyo', TIPOS_APOYO]]) {
    if (c[campo] !== undefined && c[campo] !== null && !catalogo.includes(c[campo])) {
      errores.push(`${campo}: debe ser ${catalogo.join(', ')}`);
    }
  }
  return errores;
}
const errorValidacion = (res, errores) => res.status(422).json({ error: errores[0].replace(/^\w+: /, ''), errores });

export async function list(req, res) {
  const { estado, beneficiario_id } = req.query;

  let sql = `
    SELECT c.*, b.nombre AS beneficiario_nombre, b.apellido_paterno AS beneficiario_apellido
    FROM casos c
    JOIN beneficiarios b ON b.id = c.beneficiario_id
    WHERE 1 = 1
  `;
  const params = [];

  if (estado) {
    sql += ' AND c.estado = ?';
    params.push(estado);
  }
  if (beneficiario_id) {
    sql += ' AND c.beneficiario_id = ?';
    params.push(beneficiario_id);
  }
  sql += ' ORDER BY c.creado_en DESC';

  const [rows] = await pool.query(sql, params);
  res.json(rows);
}

export async function get(req, res) {
  const [rows] = await pool.query(
    `SELECT c.*, b.nombre AS beneficiario_nombre, b.apellido_paterno AS beneficiario_apellido
     FROM casos c
     JOIN beneficiarios b ON b.id = c.beneficiario_id
     WHERE c.id = ?`,
    [req.params.id]
  );
  const row = rows[0];
  if (!row) return res.status(404).json({ error: 'Caso no encontrado' });

  const [notas] = await pool.query('SELECT * FROM notas_caso WHERE caso_id = ? ORDER BY creado_en DESC', [
    req.params.id,
  ]);

  res.json({ ...row, notas });
}

export async function create(req, res) {
  const c = req.body || {};

  if (!c.beneficiario_id || !c.tipo_apoyo) {
    return res.status(400).json({ error: 'beneficiario_id y tipo_apoyo son requeridos' });
  }

  const errores = erroresCatalogo(c);
  if (errores.length) return errorValidacion(res, errores);

  const caso = await enTransaccion(pool, async (conn) => {
    const [beneficiarioRows] = await conn.query('SELECT id FROM beneficiarios WHERE id = ?', [c.beneficiario_id]);
    if (!beneficiarioRows[0]) throw noEncontrado('Beneficiario no encontrado');

    const estado = c.estado || 'abierto';
    const [result] = await conn.query(
      `INSERT INTO casos (beneficiario_id, tipo_apoyo, descripcion, estado, prioridad, responsable, fecha_cierre)
       VALUES (:beneficiario_id, :tipo_apoyo, :descripcion, :estado, :prioridad, :responsable, :fecha_cierre)`,
      {
        beneficiario_id: c.beneficiario_id,
        tipo_apoyo: c.tipo_apoyo,
        descripcion: c.descripcion || null,
        estado,
        prioridad: c.prioridad || 'media',
        responsable: c.responsable || null,
        // Un caso que se registra ya cerrado lleva su fecha de cierre, igual que al cerrarlo después.
        fecha_cierre: estado === 'cerrado' ? fechaLocal() : null,
      }
    );

    const [[fila]] = await conn.query('SELECT * FROM casos WHERE id = ?', [result.insertId]);
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ALTA',
      tabla: 'casos',
      registroId: fila.id,
      detalles: { ...detallesCaso(fila, 'alta'), cambios: cambiosCaso({}, fila) },
    });
    return fila;
  });
  res.status(201).json(caso);
}

export async function update(req, res) {
  const c = req.body || {};
  const errores = erroresCatalogo(c);
  if (errores.length) return errorValidacion(res, errores);

  const caso = await enTransaccion(pool, async (conn) => {
    const [existingRows] = await conn.query('SELECT * FROM casos WHERE id = ? FOR UPDATE', [req.params.id]);
    const existing = existingRows[0];
    if (!existing) throw noEncontrado('Caso no encontrado');

    const nuevoEstado = c.estado ?? existing.estado;
    let fechaCierre = existing.fecha_cierre;
    if (nuevoEstado === 'cerrado' && !existing.fecha_cierre) {
      fechaCierre = fechaLocal();
    } else if (nuevoEstado !== 'cerrado') {
      fechaCierre = null;
    }

    await conn.query(
      `UPDATE casos SET
         tipo_apoyo = :tipo_apoyo,
         descripcion = :descripcion,
         estado = :estado,
         prioridad = :prioridad,
         responsable = :responsable,
         fecha_cierre = :fecha_cierre,
         actualizado_en = NOW()
       WHERE id = :id`,
      {
        id: req.params.id,
        tipo_apoyo: c.tipo_apoyo ?? existing.tipo_apoyo,
        descripcion: c.descripcion ?? existing.descripcion,
        estado: nuevoEstado,
        prioridad: c.prioridad ?? existing.prioridad,
        responsable: c.responsable ?? existing.responsable,
        fecha_cierre: fechaCierre,
      }
    );

    const [[fila]] = await conn.query('SELECT * FROM casos WHERE id = ?', [req.params.id]);
    // Un guardado sin cambios reales no deja evento.
    const cambios = cambiosCaso(existing, fila);
    if (Object.keys(cambios).length) {
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'EDICION',
        tabla: 'casos',
        registroId: fila.id,
        detalles: { ...detallesCaso(fila, operacionDe(existing, fila)), cambios },
      });
    }
    return fila;
  });
  res.json(caso);
}

export async function remove(req, res) {
  await enTransaccion(pool, async (conn) => {
    const [existingRows] = await conn.query('SELECT * FROM casos WHERE id = ? FOR UPDATE', [req.params.id]);
    const existing = existingRows[0];
    if (!existing) throw noEncontrado('Caso no encontrado');

    // Las notas se borran en cascada (fk_notas_caso): el evento deja constancia de cuántas.
    const [[{ n: notas }]] = await conn.query('SELECT COUNT(*) AS n FROM notas_caso WHERE caso_id = ?', [existing.id]);
    await conn.query('DELETE FROM casos WHERE id = ?', [existing.id]);
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ELIMINACION',
      tabla: 'casos',
      registroId: existing.id,
      detalles: {
        ...detallesCaso(existing, 'eliminacion'),
        notasEliminadas: Number(notas),
        cambios: Object.fromEntries(Object.entries(cambiosCaso({}, existing)).map(([campo, v]) => [campo, { ...v, antes: v.despues, despues: null }])),
      },
    });
  });
  res.status(204).end();
}

export async function addNota(req, res) {
  const { nota, autor } = req.body || {};
  if (!nota || !nota.trim()) {
    return res.status(400).json({ error: 'La nota no puede estar vacia' });
  }

  const fila = await enTransaccion(pool, async (conn) => {
    const [casoRows] = await conn.query('SELECT id, beneficiario_id, tipo_apoyo FROM casos WHERE id = ? FOR UPDATE', [req.params.id]);
    const caso = casoRows[0];
    if (!caso) throw noEncontrado('Caso no encontrado');

    const texto = nota.trim();
    const [result] = await conn.query('INSERT INTO notas_caso (caso_id, autor, nota) VALUES (?, ?, ?)', [
      caso.id,
      autor || req.user?.nombre || null,
      texto,
    ]);
    const [[guardada]] = await conn.query('SELECT * FROM notas_caso WHERE id = ?', [result.insertId]);
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ALTA',
      tabla: 'notas_caso',
      registroId: guardada.id,
      detalles: {
        ...detallesCaso(caso, 'nota'),
        referencia: `Nota del caso #${caso.id} · ${caso.tipo_apoyo}`,
        caso_id: caso.id,
        autor: guardada.autor,
        caracteres: texto.length,
        texto_sha256: sha256(texto),
      },
    });
    return guardada;
  });
  res.status(201).json(fila);
}
