import pool from '../db/database.js';

export async function list(req, res) {
  const { q, estado } = req.query;
  // Default stays activo-only (existing behavior for other consumers);
  // the Beneficiarios screen passes estado=all so it can filter Activo/
  // Inactivo client-side without an extra round trip.
  const activoClause = estado === 'inactivo' ? 'activo = 0' : estado === 'all' ? '1 = 1' : 'activo = 1';
  let rows;

  if (q) {
    const like = `%${q}%`;
    [rows] = await pool.query(
      `SELECT * FROM beneficiarios
       WHERE ${activoClause}
         AND (nombre LIKE ? OR apellido_paterno LIKE ? OR apellido_materno LIKE ? OR curp LIKE ?
              OR escuela_cct LIKE ? OR escuela_nombre LIKE ?)
       ORDER BY creado_en DESC`,
      [like, like, like, like, like, like]
    );
  } else {
    [rows] = await pool.query(`SELECT * FROM beneficiarios WHERE ${activoClause} ORDER BY creado_en DESC`);
  }

  res.json(rows);
}

export async function get(req, res) {
  const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });
  res.json(rows[0]);
}

export async function create(req, res) {
  const b = req.body || {};

  if (!b.nombre || !b.apellido_paterno) {
    return res.status(400).json({ error: 'Nombre y apellido paterno son requeridos' });
  }

  try {
    const [result] = await pool.query(
      `INSERT INTO beneficiarios
         (nombre, apellido_paterno, apellido_materno, curp, fecha_nacimiento, genero,
          telefono, direccion, municipio, estado_civil, nivel_socioeconomico, notas,
          escuela_cct, escuela_nombre, grado, grupo, peso, talla,
          tutor_nombre, tutor_curp, tutor_telefono)
       VALUES
         (:nombre, :apellido_paterno, :apellido_materno, :curp, :fecha_nacimiento, :genero,
          :telefono, :direccion, :municipio, :estado_civil, :nivel_socioeconomico, :notas,
          :escuela_cct, :escuela_nombre, :grado, :grupo, :peso, :talla,
          :tutor_nombre, :tutor_curp, :tutor_telefono)`,
      {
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
        peso: b.peso || null,
        talla: b.talla || null,
        tutor_nombre: b.tutor_nombre || null,
        tutor_curp: b.tutor_curp || null,
        tutor_telefono: b.tutor_telefono || null,
      }
    );

    const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [result.insertId]);
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Ya existe un beneficiario con ese CURP' });
    }
    throw err;
  }
}

export async function update(req, res) {
  const [existingRows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [req.params.id]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const b = req.body || {};

  try {
    await pool.query(
      `UPDATE beneficiarios SET
         nombre = :nombre,
         apellido_paterno = :apellido_paterno,
         apellido_materno = :apellido_materno,
         curp = :curp,
         fecha_nacimiento = :fecha_nacimiento,
         genero = :genero,
         telefono = :telefono,
         direccion = :direccion,
         municipio = :municipio,
         estado_civil = :estado_civil,
         nivel_socioeconomico = :nivel_socioeconomico,
         notas = :notas,
         escuela_cct = :escuela_cct,
         escuela_nombre = :escuela_nombre,
         grado = :grado,
         grupo = :grupo,
         peso = :peso,
         talla = :talla,
         tutor_nombre = :tutor_nombre,
         tutor_curp = :tutor_curp,
         tutor_telefono = :tutor_telefono,
         actualizado_en = NOW()
       WHERE id = :id`,
      {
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
        peso: b.peso ?? existing.peso,
        talla: b.talla ?? existing.talla,
        tutor_nombre: b.tutor_nombre ?? existing.tutor_nombre,
        tutor_curp: b.tutor_curp ?? existing.tutor_curp,
        tutor_telefono: b.tutor_telefono ?? existing.tutor_telefono,
      }
    );

    const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [req.params.id]);
    res.json(rows[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Ya existe un beneficiario con ese CURP' });
    }
    throw err;
  }
}

export async function remove(req, res) {
  const [existingRows] = await pool.query('SELECT id FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!existingRows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  await pool.query('UPDATE beneficiarios SET activo = 0, actualizado_en = NOW() WHERE id = ?', [req.params.id]);

  res.status(204).end();
}

export async function casosDeBeneficiario(req, res) {
  const [existingRows] = await pool.query('SELECT id FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!existingRows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const [rows] = await pool.query('SELECT * FROM casos WHERE beneficiario_id = ? ORDER BY creado_en DESC', [
    req.params.id,
  ]);

  res.json(rows);
}
