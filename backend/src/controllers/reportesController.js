import { readFile } from 'node:fs/promises';
import pool from '../db/database.js';
import { REPORTES, buscarReporte } from '../services/reportesOficiales.js';
import { MIME_REPORTE } from '../services/archivoReporte.js';
import { emitir, fechaLocal, formatoOError, rutaReporte } from '../services/emisionReportes.js';
import { TITULOS_LISTADOS } from '../services/listadosNominales.js';
import { sha256De } from '../utils/almacenDocumentos.js';
import { cicloEscolarDe, ciclosHistoricos, validarCiclo, validarPeriodo } from '../utils/cicloEscolar.js';

const MAX_PAGINA = 50;

function reporteOError(req) {
  const reporte = buscarReporte(req.params.tipo);
  if (!reporte) throw Object.assign(new Error(`El reporte "${req.params.tipo}" no existe`), { status: 404 });
  return reporte;
}

const definicion = ({ tipo, ref, icono, titulo, descripcion, columnas, porCiclo = false, porPeriodo = false }) => ({
  tipo, ref, icono, titulo, descripcion, columnas, porCiclo, porPeriodo,
});

// Ciclo escolar del reporte: el vigente por omisión, o uno de los históricos que el
// sistema admite (los mismos de los expedientes rezagados, utils/cicloEscolar.js).
function cicloOError(valor) {
  const { ciclo, error } = validarCiclo(valor);
  if (error) throw Object.assign(new Error(error.replace(/^ciclo_escolar: /, '')), { status: 400 });
  return ciclo;
}

// Periodo opcional (fecha_inicio / fecha_fin, AAAA-MM-DD): acota el avance del
// expediente y la actividad a ese rango de fechas dentro del ciclo consultado.
function periodoOError(fuente, ciclo) {
  const { periodo, error } = validarPeriodo(fuente?.fecha_inicio, fuente?.fecha_fin, ciclo);
  if (error) throw Object.assign(new Error(error.replace(/^\w+: /, '')), { status: 400 });
  return periodo;
}

// GET /api/reportes — catálogo con el indicador vivo de cada reporte y los totales de la cabecera.
export async function catalogo(req, res) {
  const ciclo = cicloOError(req.query.ciclo);
  const periodo = periodoOError(req.query, ciclo);
  const reportes = await Promise.all(
    REPORTES.map(async (r) => ({ ...definicion(r), indicador: (await r.consultar(ciclo, periodo)).indicador }))
  );
  const [[resumen]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM reportes_emitidos WHERE folio IS NOT NULL) AS emitidosTotal,
            (SELECT COUNT(*) FROM reportes_emitidos
              WHERE folio IS NOT NULL AND DATE_FORMAT(creado_en, '%Y-%m') = ?) AS emitidosMes,
            (SELECT COUNT(*) FROM beneficiarios WHERE activo = 1) AS alumnosActivos,
            (SELECT COUNT(*) FROM escuelas) AS planteles,
            (SELECT COUNT(DISTINCT e.cct) FROM escuelas e
               JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1) AS plantelesConAlumnos`,
    [fechaLocal(new Date()).slice(0, 7)]
  );
  res.json({ ciclo, periodo, cicloVigente: cicloEscolarDe(), ciclos: [cicloEscolarDe(), ...ciclosHistoricos()], resumen, reportes });
}

// GET /api/reportes/:tipo/datos — vista previa: los mismos datos que llevará el archivo.
export async function datos(req, res) {
  const reporte = reporteOError(req);
  const ciclo = cicloOError(req.query.ciclo);
  const periodo = periodoOError(req.query, ciclo);
  const { filas, totales, notas } = await reporte.consultar(ciclo, periodo);
  res.json({ ...definicion(reporte), ciclo, periodo, filas, totales, notas });
}

// POST /api/reportes/:tipo { formato: 'pdf' | 'xlsx', ciclo?: 'AAAA-AAAA', fecha_inicio?, fecha_fin? }
// Emite el archivo con folio, SHA-256 y auditoría (services/emisionReportes.js).
export async function generar(req, res) {
  const reporte = reporteOError(req);
  const formato = formatoOError(req.body?.formato);
  const ciclo = cicloOError(req.body?.ciclo);
  const periodo = periodoOError(req.body, ciclo);
  const { id } = await emitir(req, { reporte, formato, ciclo, periodo, obtenerDatos: () => reporte.consultar(ciclo, periodo) });
  res.status(201).json(await emitidoPorId(id));
}

const SELECT_EMITIDOS = `
  SELECT r.id, r.folio, r.tipo, r.formato, r.ciclo_escolar, r.fecha_inicio, r.fecha_fin, r.tamano_bytes, r.sha256, r.filas, r.creado_en,
         u.nombre AS autor, u.rol AS autor_rol
    FROM reportes_emitidos r LEFT JOIN usuarios u ON u.id = r.generado_por
   WHERE r.folio IS NOT NULL`;

const conTitulo = (fila) => ({ ...fila, titulo: buscarReporte(fila.tipo)?.titulo || TITULOS_LISTADOS[fila.tipo] || fila.tipo });

async function emitidoPorId(id) {
  const [[fila]] = await pool.query(`${SELECT_EMITIDOS} AND r.id = ?`, [id]);
  return fila ? conTitulo(fila) : null;
}

// GET /api/reportes/emitidos?page=&pageSize=&tipo= — histórico, del más reciente al más antiguo.
export async function emitidos(req, res) {
  const pageSize = Math.min(MAX_PAGINA, Math.max(1, Number(req.query.pageSize) || 10));
  const page = Math.max(1, Number(req.query.page) || 1);
  const pedido = String(req.query.tipo || '');
  const tipo = buscarReporte(pedido)?.tipo || (TITULOS_LISTADOS[pedido] ? pedido : null);
  const filtro = tipo ? ' AND r.tipo = ?' : '';
  const params = tipo ? [tipo] : [];
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM reportes_emitidos r WHERE r.folio IS NOT NULL${filtro}`,
    params
  );
  const [filas] = await pool.query(`${SELECT_EMITIDOS}${filtro} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [
    ...params, pageSize, (page - 1) * pageSize,
  ]);
  res.json({ total, page, pageSize, filas: filas.map(conTitulo) });
}

// GET /api/reportes/emitidos/:id/archivo — descarga con verificación de integridad:
// se recalcula el SHA-256 del archivo en disco y, si no coincide con el registrado
// al emitirlo, se rechaza (409) en lugar de entregar un archivo alterado.
export async function descargar(req, res) {
  const [[r]] = await pool.query(
    'SELECT folio, formato, archivo, sha256 FROM reportes_emitidos WHERE id = ? AND folio IS NOT NULL',
    [req.params.id]
  );
  if (!r) return res.status(404).json({ error: 'Reporte no encontrado' });

  let buffer;
  try {
    buffer = await readFile(rutaReporte(r.archivo));
  } catch (err) {
    console.error(`[dif] Archivo del reporte ${r.folio} no disponible:`, err.code);
    return res.status(410).json({ error: 'El archivo del reporte ya no está disponible en el servidor' });
  }
  const sha256 = sha256De(buffer);
  if (sha256 !== r.sha256) {
    console.error(`[dif] Integridad: el reporte ${r.folio} no coincide con su SHA-256 registrado`);
    return res.status(409).json({ error: `El archivo del reporte ${r.folio} fue modificado después de emitirse (SHA-256 distinto)` });
  }
  res.set({
    'Content-Type': MIME_REPORTE[r.formato],
    'Content-Length': buffer.length,
    'Content-Disposition': `attachment; filename="${r.folio}.${r.formato}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'X-Reporte-SHA256': sha256,
  });
  res.send(buffer);
}
