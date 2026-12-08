import pool from '../db/database.js';
import { ESTADOS } from '../services/estadoRegistro.js';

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

  // Estado de registro (services/estadoRegistro.js) y cobertura documental del ciclo
  // vigente. Todos los indicadores salen de la MISMA columna estado_registro, así que
  // cuadran entre sí:
  //   totalBeneficiarios    = preregistro + registro_completo + documentacion_entregada
  //   expedientesPendientes = preregistro + registro_completo (activos sin Expediente Integral del ciclo)
  //   coberturaDocumental   = documentacion_entregada / totalBeneficiarios
  const [conteoEstados] = await pool.query('SELECT estado_registro, COUNT(*) AS n FROM beneficiarios GROUP BY estado_registro');
  const estadosRegistro = Object.fromEntries(ESTADOS.map((e) => [e, Number(conteoEstados.find((f) => f.estado_registro === e)?.n || 0)]));
  const expedientesPendientes = estadosRegistro.preregistro + estadosRegistro.registro_completo;
  const coberturaDocumental = totalBeneficiarios
    ? Math.round((estadosRegistro.documentacion_entregada / totalBeneficiarios) * 10000) / 100
    : 0;

  const [porGrado] = await pool.query(
    `SELECT grado, COUNT(*) AS n FROM beneficiarios
     WHERE activo = 1 AND grado IS NOT NULL AND grado <> ''
     GROUP BY grado ORDER BY CAST(grado AS UNSIGNED)`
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
    criterioPendientes: 'Alumnos activos en preregistro o registro completo: aún sin Expediente Integral del ciclo vigente.',
    estadosRegistro,
    coberturaDocumental,
    porGrado,
    porMunicipio,
    casosAbiertos,
    casosEnProceso,
    casosCerrados,
    porTipoApoyo,
    recientes,
  });
}
