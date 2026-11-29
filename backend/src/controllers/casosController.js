import pool from '../db/database.js';
import { fechaLocal } from '../services/auditoria.js';

// Catalogs offered by CasoForm/Casos; anything else is rejected with 422.
export const ESTADOS_CASO = ['abierto', 'en_proceso', 'cerrado'];
export const PRIORIDADES_CASO = ['baja', 'media', 'alta'];
export const TIPOS_APOYO = ['alimentario', 'medico', 'psicologico', 'legal', 'economico', 'educativo', 'otro'];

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

  const [beneficiarioRows] = await pool.query('SELECT id FROM beneficiarios WHERE id = ?', [c.beneficiario_id]);
  if (!beneficiarioRows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const [result] = await pool.query(
    `INSERT INTO casos (beneficiario_id, tipo_apoyo, descripcion, estado, prioridad, responsable)
     VALUES (:beneficiario_id, :tipo_apoyo, :descripcion, :estado, :prioridad, :responsable)`,
    {
      beneficiario_id: c.beneficiario_id,
      tipo_apoyo: c.tipo_apoyo,
      descripcion: c.descripcion || null,
      estado: c.estado || 'abierto',
      prioridad: c.prioridad || 'media',
      responsable: c.responsable || null,
    }
  );

  const [rows] = await pool.query('SELECT * FROM casos WHERE id = ?', [result.insertId]);
  res.status(201).json(rows[0]);
}

export async function update(req, res) {
  const [existingRows] = await pool.query('SELECT * FROM casos WHERE id = ?', [req.params.id]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ error: 'Caso no encontrado' });

  const c = req.body || {};
  const errores = erroresCatalogo(c);
  if (errores.length) return errorValidacion(res, errores);
  const nuevoEstado = c.estado ?? existing.estado;

  let fechaCierre = existing.fecha_cierre;
  if (nuevoEstado === 'cerrado' && !existing.fecha_cierre) {
    fechaCierre = fechaLocal();
  } else if (nuevoEstado !== 'cerrado') {
    fechaCierre = null;
  }

  await pool.query(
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

  const [rows] = await pool.query('SELECT * FROM casos WHERE id = ?', [req.params.id]);
  res.json(rows[0]);
}

export async function remove(req, res) {
  const [existingRows] = await pool.query('SELECT * FROM casos WHERE id = ?', [req.params.id]);
  if (!existingRows[0]) return res.status(404).json({ error: 'Caso no encontrado' });

  await pool.query('DELETE FROM casos WHERE id = ?', [req.params.id]);
  res.status(204).end();
}

export async function addNota(req, res) {
  const [casoRows] = await pool.query('SELECT id FROM casos WHERE id = ?', [req.params.id]);
  if (!casoRows[0]) return res.status(404).json({ error: 'Caso no encontrado' });

  const { nota, autor } = req.body || {};
  if (!nota || !nota.trim()) {
    return res.status(400).json({ error: 'La nota no puede estar vacia' });
  }

  const [result] = await pool.query('INSERT INTO notas_caso (caso_id, autor, nota) VALUES (?, ?, ?)', [
    req.params.id,
    autor || req.user?.nombre || null,
    nota.trim (),
  ]);

  const [rows] = await pool.query('SELECT * FROM notas_caso WHERE id = ?', [result.insertId]);
  res.status(201).json(rows[0]);
}
