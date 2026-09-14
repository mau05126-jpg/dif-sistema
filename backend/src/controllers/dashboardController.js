import pool from '../db/database.js';

export async function stats(req, res) {
  const [[{ n: totalBeneficiarios }]] = await pool.query(
    'SELECT COUNT(*) AS n FROM beneficiarios WHERE activo = 1'
  );

  const [[{ n: escuelasAtendidas }]] = await pool.query(
    "SELECT COUNT(DISTINCT escuela_cct) AS n FROM beneficiarios WHERE activo = 1 AND escuela_cct IS NOT NULL AND escuela_cct <> ''"
  );

  const [[{ n: nuevosEsteMes }]] = await pool.query(
    `SELECT COUNT(*) AS n FROM beneficiarios
     WHERE activo = 1 AND DATE_FORMAT(creado_en, '%Y-%m') = DATE_FORMAT(NOW(), '%Y-%m')`
  );

  // A record is "pending" when it's missing the CURP or the school assignment
  // it needs to be considered a complete file for the program.
  const [[{ n: expedientesPendientes }]] = await pool.query(
    `SELECT COUNT(*) AS n FROM beneficiarios
     WHERE activo = 1 AND (curp IS NULL OR curp = '' OR escuela_cct IS NULL OR escuela_cct = '')`
  );

  const [porGrado] = await pool.query(
    `SELECT grado, COUNT(*) AS n FROM beneficiarios
     WHERE activo = 1 AND grado IS NOT NULL AND grado <> ''
     GROUP BY grado ORDER BY grado`
  );

  const [porMunicipio] = await pool.query(
    `SELECT municipio, COUNT(*) AS n FROM beneficiarios
     WHERE activo = 1 AND municipio IS NOT NULL AND municipio <> ''
     GROUP BY municipio ORDER BY n DESC`
  );

  const [[{ n: casosAbiertos }]] = await pool.query("SELECT COUNT(*) AS n FROM casos WHERE estado = 'abierto'");
  const [[{ n: casosEnProceso }]] = await pool.query(
    "SELECT COUNT(*) AS n FROM casos WHERE estado = 'en_proceso'"
  );
  const [[{ n: casosCerrados }]] = await pool.query("SELECT COUNT(*) AS n FROM casos WHERE estado = 'cerrado'");

  const [porTipoApoyo] = await pool.query(
    'SELECT tipo_apoyo, COUNT(*) AS n FROM casos GROUP BY tipo_apoyo ORDER BY n DESC'
  );

  const [recientes] = await pool.query(
    `SELECT c.*, b.nombre AS beneficiario_nombre, b.apellido_paterno AS beneficiario_apellido
     FROM casos c
     JOIN beneficiarios b ON b.id = c.beneficiario_id
     ORDER BY c.creado_en DESC
     LIMIT 5`
  );

  res.json({
    totalBeneficiarios,
    escuelasAtendidas,
    nuevosEsteMes,
    expedientesPendientes,
    porGrado,
    porMunicipio,
    casosAbiertos,
    casosEnProceso,
    casosCerrados,
    porTipoApoyo,
    recientes,
  });
}
