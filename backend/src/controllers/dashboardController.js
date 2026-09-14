import db from '../db/database.js';

export function stats(req, res) {
  const totalBeneficiarios = db
    .prepare('SELECT COUNT(*) AS n FROM beneficiarios WHERE activo = 1')
    .get().n;

  const escuelasAtendidas = db
    .prepare(
      "SELECT COUNT(DISTINCT escuela_cct) AS n FROM beneficiarios WHERE activo = 1 AND escuela_cct IS NOT NULL AND escuela_cct <> ''"
    )
    .get().n;

  const nuevosEsteMes = db
    .prepare(
      "SELECT COUNT(*) AS n FROM beneficiarios WHERE activo = 1 AND strftime('%Y-%m', creado_en) = strftime('%Y-%m', 'now')"
    )
    .get().n;

  // A record is "pending" when it's missing the CURP or the school assignment
  // it needs to be considered a complete file for the program.
  const expedientesPendientes = db
    .prepare(
      `SELECT COUNT(*) AS n FROM beneficiarios
       WHERE activo = 1 AND (curp IS NULL OR curp = '' OR escuela_cct IS NULL OR escuela_cct = '')`
    )
    .get().n;

  const porGrado = db
    .prepare(
      `SELECT grado, COUNT(*) AS n FROM beneficiarios
       WHERE activo = 1 AND grado IS NOT NULL AND grado <> ''
       GROUP BY grado ORDER BY grado`
    )
    .all();

  const porMunicipio = db
    .prepare(
      `SELECT municipio, COUNT(*) AS n FROM beneficiarios
       WHERE activo = 1 AND municipio IS NOT NULL AND municipio <> ''
       GROUP BY municipio ORDER BY n DESC`
    )
    .all();

  const casosAbiertos = db.prepare("SELECT COUNT(*) AS n FROM casos WHERE estado = 'abierto'").get().n;
  const casosEnProceso = db
    .prepare("SELECT COUNT(*) AS n FROM casos WHERE estado = 'en_proceso'")
    .get().n;
  const casosCerrados = db.prepare("SELECT COUNT(*) AS n FROM casos WHERE estado = 'cerrado'").get().n;

  const porTipoApoyo = db
    .prepare('SELECT tipo_apoyo, COUNT(*) AS n FROM casos GROUP BY tipo_apoyo ORDER BY n DESC')
    .all();

  const recientes = db
    .prepare(
      `SELECT c.*, b.nombre AS beneficiario_nombre, b.apellido_paterno AS beneficiario_apellido
       FROM casos c
       JOIN beneficiarios b ON b.id = c.beneficiario_id
       ORDER BY c.creado_en DESC
       LIMIT 5`
    )
    .all();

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
