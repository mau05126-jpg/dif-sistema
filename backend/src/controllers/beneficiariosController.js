import db from '../db/database.js';

export function list(req, res) {
  const { q, estado } = req.query;
  // Default stays activo-only (existing behavior for other consumers);
  // the Beneficiarios screen passes estado=all so it can filter Activo/
  // Inactivo client-side without an extra round trip.
  const activoClause = estado === 'inactivo' ? 'activo = 0' : estado === 'all' ? '1 = 1' : 'activo = 1';
  let rows;

  if (q) {
    const like = `%${q}%`;
    rows = db
      .prepare(
        `SELECT * FROM beneficiarios
         WHERE ${activoClause}
           AND (nombre LIKE ? OR apellido_paterno LIKE ? OR apellido_materno LIKE ? OR curp LIKE ?
                OR escuela_cct LIKE ? OR escuela_nombre LIKE ?)
         ORDER BY creado_en DESC`
      )
      .all(like, like, like, like, like, like);
  } else {
    rows = db.prepare(`SELECT * FROM beneficiarios WHERE ${activoClause} ORDER BY creado_en DESC`).all();
  }

  res.json(rows);
}

export function get(req, res) {
  const row = db.prepare('SELECT * FROM beneficiarios WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Beneficiario no encontrado' });
  res.json(row);
}

export function create(req, res) {
  const b = req.body || {};

  if (!b.nombre || !b.apellido_paterno) {
    return res.status(400).json({ error: 'Nombre y apellido paterno son requeridos' });
  }

  try {
    const info = db
      .prepare(
        `INSERT INTO beneficiarios
           (nombre, apellido_paterno, apellido_materno, curp, fecha_nacimiento, genero,
            telefono, direccion, municipio, estado_civil, nivel_socioeconomico, notas,
            escuela_cct, escuela_nombre, grado, grupo, tutor_legal)
         VALUES
           (@nombre, @apellido_paterno, @apellido_materno, @curp, @fecha_nacimiento, @genero,
            @telefono, @direccion, @municipio, @estado_civil, @nivel_socioeconomico, @notas,
            @escuela_cct, @escuela_nombre, @grado, @grupo, @tutor_legal)`
      )
      .run({
        nombre: b.nombre,
        apellido_paterno: b.apellido_paterno,
        apellido_materno: b.apellido_materno || null,
        curp: b.curp || null,
        fecha_nacimiento: b.fecha_nacimiento || null,
        genero: b.genero || null,
        telefono: b.telefono || null,
        direccion: b.direccion || null,
        municipio: b.municipio || null,
        estado_civil: b.estado_civil || null,
        nivel_socioeconomico: b.nivel_socioeconomico || null,
        notas: b.notas || null,
        escuela_cct: b.escuela_cct || null,
        escuela_nombre: b.escuela_nombre || null,
        grado: b.grado || null,
        grupo: b.grupo || null,
        tutor_legal: b.tutor_legal || null,
      });

    const created = db.prepare('SELECT * FROM beneficiarios WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json(created);
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Ya existe un beneficiario con ese CURP' });
    }
    throw err;
  }
}

export function update(req, res) {
  const existing = db.prepare('SELECT * FROM beneficiarios WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const b = req.body || {};

  try {
    db.prepare(
      `UPDATE beneficiarios SET
         nombre = @nombre,
         apellido_paterno = @apellido_paterno,
         apellido_materno = @apellido_materno,
         curp = @curp,
         fecha_nacimiento = @fecha_nacimiento,
         genero = @genero,
         telefono = @telefono,
         direccion = @direccion,
         municipio = @municipio,
         estado_civil = @estado_civil,
         nivel_socioeconomico = @nivel_socioeconomico,
         notas = @notas,
         escuela_cct = @escuela_cct,
         escuela_nombre = @escuela_nombre,
         grado = @grado,
         grupo = @grupo,
         tutor_legal = @tutor_legal,
         actualizado_en = datetime('now')
       WHERE id = @id`
    ).run({
      id: req.params.id,
      nombre: b.nombre ?? existing.nombre,
      apellido_paterno: b.apellido_paterno ?? existing.apellido_paterno,
      apellido_materno: b.apellido_materno ?? existing.apellido_materno,
      curp: b.curp ?? existing.curp,
      fecha_nacimiento: b.fecha_nacimiento ?? existing.fecha_nacimiento,
      genero: b.genero ?? existing.genero,
      telefono: b.telefono ?? existing.telefono,
      direccion: b.direccion ?? existing.direccion,
      municipio: b.municipio ?? existing.municipio,
      estado_civil: b.estado_civil ?? existing.estado_civil,
      nivel_socioeconomico: b.nivel_socioeconomico ?? existing.nivel_socioeconomico,
      notas: b.notas ?? existing.notas,
      escuela_cct: b.escuela_cct ?? existing.escuela_cct,
      escuela_nombre: b.escuela_nombre ?? existing.escuela_nombre,
      grado: b.grado ?? existing.grado,
      grupo: b.grupo ?? existing.grupo,
      tutor_legal: b.tutor_legal ?? existing.tutor_legal,
    });

    res.json(db.prepare('SELECT * FROM beneficiarios WHERE id = ?').get(req.params.id));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Ya existe un beneficiario con ese CURP' });
    }
    throw err;
  }
}

export function remove(req, res) {
  const existing = db.prepare('SELECT * FROM beneficiarios WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  db.prepare("UPDATE beneficiarios SET activo = 0, actualizado_en = datetime('now') WHERE id = ?").run(
    req.params.id
  );

  res.status(204).end();
}

export function casosDeBeneficiario(req, res) {
  const existing = db.prepare('SELECT id FROM beneficiarios WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const rows = db
    .prepare('SELECT * FROM casos WHERE beneficiario_id = ? ORDER BY creado_en DESC')
    .all(req.params.id);

  res.json(rows);
}
