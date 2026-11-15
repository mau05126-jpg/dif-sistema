import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import pool from '../db/database.js';
import { leerPadronExcel } from '../utils/leerPadronExcel.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';
import { cifrarBeneficiario } from '../utils/cifrado.js';
import { actorDe, registrarAuditoria } from '../services/auditoria.js';
import { recalcularEstados } from '../services/estadoRegistro.js';

// Carga del padrón (hojas "Menores" y "Escuelas") como proceso en segundo
// plano: POST devuelve un jobId de inmediato y el frontend consulta el avance
// con GET /:jobId. Así una carga de miles de filas no bloquea la petición HTTP
// ni depende de su timeout.

const TAMANO_LOTE = 1000;
const RETENCION_JOB_MS = 10 * 60 * 1000;

const jobs = new Map();
let jobEnCurso = null; // solo una carga a la vez

const COLUMNAS_ESCUELA = ['cct', 'nombre', 'localidad', 'nivel', 'turno', 'sostenimiento', 'marginacion', 'num_beneficiarios', 'folio'];
// La CURP se guarda cifrada (utils/cifrado.js) junto con sus índices curp_hash y
// curp_base_hash; la llave de duplicado del padrón es curp_hash (UNIQUE).
const COLUMNAS_MENOR = ['curp', 'curp_hash', 'curp_base_hash', 'nombre', 'apellido_paterno', 'apellido_materno', 'fecha_nacimiento', 'genero',
  'municipio', 'direccion', 'escuela_cct', 'escuela_nombre', 'grado', 'grupo'];

// INSERT ... VALUES ? AS nueva ON DUPLICATE KEY UPDATE (sintaxis de MySQL 8.0.19+).
// La clave de duplicado es escuelas.cct (PK) y beneficiarios.curp_hash (UNIQUE), así
// que volver a cargar el mismo archivo actualiza en lugar de duplicar. En
// beneficiarios no se toca `activo`: una baja registrada en el sistema se respeta.
//
// Cruce con el Registro por PDF (misma tabla `beneficiarios`, misma llave CURP):
//  - Una celda vacía del Excel no borra lo que ya hay (COALESCE): peso, talla, tutor o
//    domicilio capturados del PDF se conservan al volver a cargar el padrón.
//  - Si el alumno ya tiene su Expediente Integral del ciclo vigente (registrado por PDF),
//    el plantel lo fija ese documento oficial: el Excel no le cambia la escuela.
function sqlUpsert(tabla, columnas, clave, { protegidas = {} } = {}) {
  const actualizar = columnas
    .filter((c) => c !== clave)
    // `${tabla}.${c}` es el valor actual; sin calificar sería ambiguo con el alias `nueva`.
    .map((c) => {
      const actual = `${tabla}.${c}`;
      const nuevoONada = `COALESCE(nueva.${c}, ${actual})`;
      return `${c} = ${protegidas[c] ? `IF(${protegidas[c]}, ${actual}, ${nuevoONada})` : nuevoONada}`;
    })
    .join(', ');
  return `INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES ? AS nueva ON DUPLICATE KEY UPDATE ${actualizar}`;
}
const CON_EXPEDIENTE_DEL_CICLO = `EXISTS (SELECT 1 FROM documentos d
   WHERE d.beneficiario_id = beneficiarios.id AND d.categoria = 'formato_registro' AND d.ciclo_escolar = ? AND d.activo = 1)`;
const SQL_ESCUELAS = sqlUpsert('escuelas', COLUMNAS_ESCUELA, 'cct');
const SQL_MENORES = sqlUpsert('beneficiarios', COLUMNAS_MENOR, 'curp_hash', {
  protegidas: { escuela_cct: CON_EXPEDIENTE_DEL_CICLO, escuela_nombre: CON_EXPEDIENTE_DEL_CICLO },
});

async function insertarPorLotes(conn, sql, columnas, filas, alAvanzar, extras = []) {
  for (let i = 0; i < filas.length; i += TAMANO_LOTE) {
    const lote = filas.slice(i, i + TAMANO_LOTE).map((f) => columnas.map((c) => f[c] ?? null));
    await conn.query(sql, [lote, ...extras]);
    alAvanzar(Math.min(i + TAMANO_LOTE, filas.length));
  }
}

function vistaPublica(job) {
  const { ruta, actor, ...publico } = job;
  return publico;
}

async function procesar(job) {
  let conn;
  try {
    const { menores: leidos, escuelas, omitidos } = await leerPadronExcel(job.ruta);
    let menores = leidos;
    job.total = { escuelas: escuelas.length, menores: leidos.length };
    // Solo números de fila (nunca datos personales) para que el admin los revise en el Excel.
    job.omitidos = {
      escuelas: omitidos.escuelas.length,
      menores: omitidos.menores.length,
      filasMenores: omitidos.menores.slice(0, 50),
    };

    conn = await pool.getConnection();
    const [[{ n: antes }]] = await conn.query('SELECT COUNT(*) AS n FROM beneficiarios');

    // Todo o nada: si falla un lote, se revierte la carga completa.
    await conn.beginTransaction();

    job.fase = 'escuelas';
    await insertarPorLotes(conn, SQL_ESCUELAS, COLUMNAS_ESCUELA, escuelas, (n) => {
      job.procesados.escuelas = n;
    });

    // beneficiarios.escuela_cct es llave foránea de escuelas: un alumno cuyo CCT no
    // está en el catálogo (ni en la hoja Escuelas recién cargada) se omite y se cuenta,
    // en lugar de revertir la carga completa.
    const [catalogo] = await conn.query('SELECT cct FROM escuelas');
    const cctValidos = new Set(catalogo.map((e) => e.cct.toUpperCase()));
    menores = leidos.filter((m) => !m.escuela_cct || cctValidos.has(String(m.escuela_cct).toUpperCase()));
    job.omitidos.sinPlantel = leidos.length - menores.length;

    job.fase = 'menores';
    // El ciclo vigente va dos veces: una por cada columna protegida (escuela_cct, escuela_nombre).
    const ciclo = cicloEscolarDe();
    await insertarPorLotes(conn, SQL_MENORES, COLUMNAS_MENOR, menores.map(cifrarBeneficiario), (n) => {
      job.procesados.menores = n;
    }, [ciclo, ciclo]);
    // Los alumnos nuevos entran como preregistro; los existentes pueden cambiar de estado
    // si el Excel les completó algún dato del registro.
    const estadosCambiados = await recalcularEstados(conn, { ciclo });

    // Un evento de auditoría por tabla con los totales (no uno por alumno), en la
    // misma transacción: si la carga se revierte, los eventos también.
    const [[{ n: despues }]] = await conn.query('SELECT COUNT(*) AS n FROM beneficiarios');
    const nuevos = despues - antes;
    const origen = { archivo: job.archivo, carga: job.id };
    await registrarAuditoria(conn, job.actor, {
      accion: 'CARGA',
      tabla: 'escuelas',
      detalles: { referencia: `Carga del padrón: ${escuelas.length} escuelas`, ...origen, procesadas: escuelas.length, omitidas: omitidos.escuelas.length },
    });
    await registrarAuditoria(conn, job.actor, {
      accion: 'CARGA',
      tabla: 'beneficiarios',
      detalles: {
        referencia: `Carga del padrón: ${nuevos} nuevos, ${menores.length - nuevos} actualizados`,
        ...origen,
        nuevos,
        actualizados: menores.length - nuevos,
        omitidos: omitidos.menores.length,
        sinPlantelEnCatalogo: job.omitidos.sinPlantel,
        estadosRecalculados: estadosCambiados,
      },
    });

    await conn.commit();
    job.resultado = {
      escuelas: escuelas.length,
      menoresNuevos: nuevos,
      menoresActualizados: menores.length - nuevos,
    };
    job.estado = 'completado';
    job.fase = 'completado';
    console.log(
      `[dif] Carga de padrón ${job.id} completada por ${job.usuario}: ${escuelas.length} escuelas, ` +
        `${nuevos} beneficiarios nuevos, ${menores.length - nuevos} actualizados, ` +
        `${omitidos.menores.length} filas omitidas (${Date.now() - job.inicio} ms)`
    );
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    job.estado = 'error';
    job.fase = 'error';
    // Los errores de validación (status 4xx) se muestran tal cual; los de MySQL
    // o internos se registran en consola y se resumen para no exponer detalles.
    job.error = err.status
      ? err.message
      : `No se pudo completar la carga${err.code ? ` (${err.code})` : ''}. Ningún registro fue modificado.`;
    console.error(`[dif] Carga de padrón ${job.id} fallida:`, err);
  } finally {
    conn?.release();
    await unlink(job.ruta).catch(() => {}); // el archivo temporal nunca se conserva
    jobEnCurso = null;
    job.fin = Date.now();
    setTimeout(() => jobs.delete(job.id), RETENCION_JOB_MS).unref();
  }
}

export async function iniciarCarga(req, res) {
  if (!req.file) {
    return res.status(400).json({ error: 'Adjunte el libro de Excel (.xlsx o .xlsm)' });
  }
  if (jobEnCurso) {
    await unlink(req.file.path).catch(() => {});
    return res.status(409).json({ error: 'Ya hay una carga en curso. Espere a que termine.', jobId: jobEnCurso });
  }

  const job = {
    id: randomUUID(),
    estado: 'procesando',
    fase: 'leyendo',
    archivo: req.file.originalname,
    usuario: req.user.email,
    actor: actorDe(req),
    inicio: Date.now(),
    total: { escuelas: 0, menores: 0 },
    procesados: { escuelas: 0, menores: 0 },
    ruta: req.file.path,
  };
  jobs.set(job.id, job);
  jobEnCurso = job.id;

  procesar(job); // sin await: la respuesta sale de inmediato y el avance se consulta aparte
  res.status(202).json({ jobId: job.id });
}

export function estadoCarga(req, res) {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Carga no encontrada o expirada' });
  res.json(vistaPublica(job));
}
