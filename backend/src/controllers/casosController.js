import db from '../db/database.js';

export function list(req, res) {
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

  res.json(db.prepare(sql).all(...params));
}

export function get(req, res) {
  const row = db
    .prepare(
      `SELECT c.*, b.nombre AS beneficiario_nombre, b.apellido_paterno AS beneficiario_apellido
       FROM casos c
       JOIN beneficiarios b ON b.id = c.beneficiario_id
       WHERE c.id = ?`
    )
    .get(req.params.id);

  if (!row) return res.status(404).json({ error: 'Caso no encontrado' });

  const notas = db
    .prepare('SELECT * FROM notas_caso WHERE caso_id = ? ORDER BY creado_en DESC')
    .all(req.params.id);

  res.json({ ...row, notas });
}

export function create(req, res) {
  const c = req.body || {};

  if (!c.beneficiario_id || !c.tipo_apoyo) {
    return res.status(400).json({ error: 'beneficiario_id y tipo_apoyo son requeridos' });
  }

  const beneficiario = db.prepare('SELECT id FROM beneficiarios WHERE id = ?').get(c.beneficiario_id);
  if (!beneficiario) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const info = db
    .prepare(
      `INSERT INTO casos (beneficiario_id, tipo_apoyo, descripcion, estado, prioridad, responsable)
       VALUES (@beneficiario_id, @tipo_apoyo, @descripcion, @estado, @prioridad, @responsable)`
    )
    .run({
      beneficiario_id: c.beneficiario_id,
      tipo_apoyo: c.tipo_apoyo,
      descripcion: c.descripcion || null,
      estado: c.estado || 'abierto',
      prioridad: c.prioridad || 'media',
      responsable: c.responsable || null,
    });

  res.status(201).json(db.prepare('SELECT * FROM casos WHERE id = ?').get(info.lastInsertRowid));
}

export function update(req, res) {
  const existing = db.prepare('SELECT * FROM casos WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Caso no encontrado' });

  const c = req.body || {};
  const nuevoEstado = c.estado ?? existing.estado;

  let fechaCierre = existing.fecha_cierre;
  if (nuevoEstado === 'cerrado' && !existing.fecha_cierre) {
    fechaCierre = new Date().toISOString();
  } else if (nuevoEstado !== 'cerrado') {
    fechaCierre = null;
  }

  db.prepare(
    `UPDATE casos SET
       tipo_apoyo = @tipo_apoyo,
       descripcion = @descripcion,
       estado = @estado,
       prioridad = @prioridad,
       responsable = @responsable,
       fecha_cierre = @fecha_cierre,
       actualizado_en = datetime('now')
     WHERE id = @id`
  ).run({
    id: req.params.id,
    tipo_apoyo: c.tipo_apoyo ?? existing.tipo_apoyo,
    descripcion: c.descripcion ?? existing.descripcion,
    estado: nuevoEstado,
    prioridad: c.prioridad ?? existing.prioridad,
    responsable: c.responsable ?? existing.responsable,
    fecha_cierre: fechaCierre,
  });

  res.json(db.prepare('SELECT * FROM casos WHERE id = ?').get(req.params.id));
}

export function remove(req, res) {
  const existing = db.prepare('SELECT * FROM casos WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Caso no encontrado' });

  db.prepare('DELETE FROM casos WHERE id = ?').run(req.params.id);
  res.status(204).end();
}

export function addNota(req, res) {
  const caso = db.prepare('SELECT id FROM casos WHERE id = ?').get(req.params.id);
  if (!caso) return res.status(404).json({ error: 'Caso no encontrado' });

  const { nota, autor } = req.body || {};
  if (!nota || !nota.trim()) {
    return res.status(400).json({ error: 'La nota no puede estar vacia' });
  }

  const info = db
    .prepare('INSERT INTO notas_caso (caso_id, autor, nota) VALUES (?, ?, ?)')
    .run(req.params.id, autor || req.user?.nombre || null, nota.trim());

  res.status(201).json(db.prepare('SELECT * FROM notas_caso WHERE id = ?').get(info.lastInsertRowid));
}
