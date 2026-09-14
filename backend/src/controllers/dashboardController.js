import db from '../db/database.js';

export function stats(req, res) {
  const totalBeneficiarios = db
    .prepare('SELECT COUNT(*) AS n FROM beneficiarios WHERE activo = 1')
    .get().n;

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

  res.json({ totalBeneficiarios, casosAbiertos, casosEnProceso, casosCerrados, porTipoApoyo, recientes });
}
