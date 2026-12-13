import pool from '../db/database.js';
import { ESTADOS } from '../services/estadoRegistro.js';

// Actividad reciente del tablero: sale de la bitácora de auditoría, que registra
// TODO lo que cambia en el sistema (altas, ediciones, documentos, reportes emitidos,
// cargas y casos). Al tablero solo llega un resumen seguro de cada evento: fecha,
// acción, tipo, referencia legible, autor y un enlace. Nunca la IP, los cambios
// campo por campo ni los hashes. Los eventos de cuentas (usuarios) solo los ve el
// Administrador, igual que la pantalla Usuarios y Roles.
const ACTIVIDAD_LIMITE = 8;

function enlaceDe(e, detalles) {
  if (e.accion === 'ELIMINACION') return null;
  const id = e.registro_id;
  switch (e.tabla_afectada) {
    case 'beneficiarios':
      return e.accion === 'CARGA' ? null : `/beneficiarios/${id}`;
    case 'documentos':
      return detalles.beneficiario_id ? `/beneficiarios/${detalles.beneficiario_id}` : '/escuelas';
    case 'escuelas':
      return '/escuelas';
    case 'reportes_emitidos':
      return '/reportes';
    case 'casos':
      return `/casos/${id}`;
    case 'notas_caso':
      return detalles.caso_id ? `/casos/${detalles.caso_id}` : null;
    case 'usuarios':
      return '/usuarios';
    default:
      return null;
  }
}

async function actividadReciente(esAdmin) {
  const filtro = esAdmin ? '' : "WHERE a.tabla_afectada <> 'usuarios'";
  const [eventos] = await pool.query(
    `SELECT a.id, a.fecha, a.accion, a.tabla_afectada, a.registro_id, a.detalles, u.nombre AS usuario
       FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
       ${filtro}
      ORDER BY a.id DESC
      LIMIT ?`,
    [ACTIVIDAD_LIMITE]
  );
  const [[{ hoy }]] = await pool.query(
    `SELECT COUNT(*) AS hoy FROM auditoria a ${filtro ? `${filtro} AND` : 'WHERE'} a.fecha >= CURDATE()`
  );
  const actividad = eventos.map((e) => {
    let detalles = {};
    try {
      detalles = e.detalles ? JSON.parse(e.detalles) : {};
    } catch {
      // detalles ilegible: se muestra el evento sin referencia
    }
    return {
      id: e.id,
      fecha: e.fecha,
      accion: e.accion,
      tabla: e.tabla_afectada,
      origen: detalles.origen || null,
      referencia: typeof detalles.referencia === 'string' ? detalles.referencia.slice(0, 160) : null,
      usuario: e.usuario || 'Sistema',
      enlace: enlaceDe(e, detalles),
    };
  });
  return { actividad, actividadHoy: Number(hoy) };
}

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

  const { actividad, actividadHoy } = await actividadReciente(req.user.rol === 'admin');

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
    actividad,
    actividadHoy,
  });
}
