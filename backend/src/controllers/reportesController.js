import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from '../db/database.js';
import { REPORTES, buscarReporte } from '../services/reportesOficiales.js';
import { MIME_REPORTE, generarPdf, generarXlsx } from '../services/archivoReporte.js';
import { sha256De } from '../utils/almacenDocumentos.js';
import { cicloEscolarDe, ciclosHistoricos, validarCiclo } from '../utils/cicloEscolar.js';
import { actorDe, registrarAuditoria } from '../services/auditoria.js';

// Carpeta privada de reportes emitidos (misma idea que DOCUMENTOS_DIR): nunca se
// sirve estática; los archivos salen solo por GET /api/reportes/emitidos/:id/archivo.
const DIR_POR_DEFECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/reportes');
const REPORTES_DIR = process.env.REPORTES_DIR ? path.resolve(process.env.REPORTES_DIR) : DIR_POR_DEFECTO;
mkdirSync(REPORTES_DIR, { recursive: true });
const rutaReporte = (archivo) => path.join(REPORTES_DIR, path.basename(archivo));

const FORMATOS = { pdf: generarPdf, xlsx: generarXlsx };

// "AAAA-MM-DD HH:MM:SS" en la hora local del proceso de Node.
function fechaLocal(d) {
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const MAX_PAGINA = 50;

function reporteOError(req) {
  const reporte = buscarReporte(req.params.tipo);
  if (!reporte) throw Object.assign(new Error(`El reporte "${req.params.tipo}" no existe`), { status: 404 });
  return reporte;
}

const definicion = ({ tipo, ref, icono, titulo, descripcion, columnas, porCiclo = false }) => ({
  tipo, ref, icono, titulo, descripcion, columnas, porCiclo,
});

// Ciclo escolar del reporte: el vigente por omisión, o uno de los históricos que el
// sistema admite (los mismos de los expedientes rezagados, utils/cicloEscolar.js).
function cicloOError(valor) {
  const { ciclo, error } = validarCiclo(valor);
  if (error) throw Object.assign(new Error(error.replace(/^ciclo_escolar: /, '')), { status: 400 });
  return ciclo;
}

// GET /api/reportes — catálogo con el indicador vivo de cada reporte y los totales de la cabecera.
export async function catalogo(req, res) {
  const ciclo = cicloOError(req.query.ciclo);
  const reportes = await Promise.all(
    REPORTES.map(async (r) => ({ ...definicion(r), indicador: (await r.consultar(ciclo)).indicador }))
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
  res.json({ ciclo, cicloVigente: cicloEscolarDe(), ciclos: [cicloEscolarDe(), ...ciclosHistoricos()], resumen, reportes });
}

// GET /api/reportes/:tipo/datos — vista previa: los mismos datos que llevará el archivo.
export async function datos(req, res) {
  const reporte = reporteOError(req);
  const ciclo = cicloOError(req.query.ciclo);
  const { filas, totales, notas } = await reporte.consultar(ciclo);
  res.json({ ...definicion(reporte), ciclo, filas, totales, notas });
}

// POST /api/reportes/:tipo { formato: 'pdf' | 'xlsx', ciclo?: 'AAAA-AAAA' }
// Emite el archivo y lo registra en una transacción: el INSERT da el id con el que
// se arma el folio (que va impreso en el archivo); luego se escribe el archivo, se
// guardan su tamaño y su SHA-256 real, y la emisión queda en la auditoría forense.
// Si algo falla, no queda fila, archivo ni evento.
export async function generar(req, res) {
  const reporte = reporteOError(req);
  const formato = String(req.body?.formato || '').toLowerCase();
  if (!FORMATOS[formato]) return res.status(400).json({ error: 'formato: use "pdf" o "xlsx"' });

  const ciclo = cicloOError(req.body?.ciclo);
  const fecha = new Date();
  const archivo = `${randomUUID()}.${formato}`;
  const conn = await pool.getConnection();
  let escrito = false;
  try {
    await conn.beginTransaction();
    // creado_en explícito con la hora local del servidor: es la misma que va impresa
    // en el archivo (el contenedor de MySQL corre en UTC y NOW() no coincidiría).
    const [ins] = await conn.query(
      'INSERT INTO reportes_emitidos (tipo, formato, ciclo_escolar, archivo, generado_por, creado_en) VALUES (?, ?, ?, ?, ?, ?)',
      [reporte.tipo, formato, ciclo, archivo, req.user.id, fechaLocal(fecha)]
    );
    const folio = `${reporte.prefijo}-${fecha.getFullYear()}-${String(ins.insertId).padStart(5, '0')}`;
    const datosReporte = await reporte.consultar(ciclo);
    const buffer = await FORMATOS[formato](reporte, datosReporte, {
      folio, ciclo, fecha, autor: req.user.nombre, rol: req.user.rol,
    });
    await writeFile(rutaReporte(archivo), buffer, { flag: 'wx' });
    escrito = true;
    const sha256 = sha256De(buffer);
    await conn.query(
      'UPDATE reportes_emitidos SET folio = ?, tamano_bytes = ?, sha256 = ?, filas = ? WHERE id = ?',
      [folio, buffer.length, sha256, datosReporte.filas.length, ins.insertId]
    );
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ALTA',
      tabla: 'reportes_emitidos',
      registroId: ins.insertId,
      detalles: {
        referencia: `${folio} · ${reporte.titulo}`,
        origen: 'emision_reporte',
        tipo: reporte.tipo,
        formato,
        ciclo_escolar: ciclo,
        filas: datosReporte.filas.length,
        sha256,
      },
    });
    await conn.commit();
    res.status(201).json(await emitidoPorId(ins.insertId));
  } catch (err) {
    await conn.rollback();
    if (escrito) await unlink(rutaReporte(archivo)).catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

const SELECT_EMITIDOS = `
  SELECT r.id, r.folio, r.tipo, r.formato, r.ciclo_escolar, r.tamano_bytes, r.sha256, r.filas, r.creado_en,
         u.nombre AS autor, u.rol AS autor_rol
    FROM reportes_emitidos r LEFT JOIN usuarios u ON u.id = r.generado_por
   WHERE r.folio IS NOT NULL`;

const conTitulo = (fila) => ({ ...fila, titulo: buscarReporte(fila.tipo)?.titulo || fila.tipo });

async function emitidoPorId(id) {
  const [[fila]] = await pool.query(`${SELECT_EMITIDOS} AND r.id = ?`, [id]);
  return fila ? conTitulo(fila) : null;
}

// GET /api/reportes/emitidos?page=&pageSize=&tipo= — histórico, del más reciente al más antiguo.
export async function emitidos(req, res) {
  const pageSize = Math.min(MAX_PAGINA, Math.max(1, Number(req.query.pageSize) || 10));
  const page = Math.max(1, Number(req.query.page) || 1);
  const tipo = buscarReporte(String(req.query.tipo || ''))?.tipo || null;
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
