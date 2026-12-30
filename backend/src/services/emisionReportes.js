import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from '../db/database.js';
import { MIME_REPORTE, generarPdf, generarXlsx } from './archivoReporte.js';
import { sha256De } from '../utils/almacenDocumentos.js';
import { actorDe, registrarAuditoria } from './auditoria.js';
import { validarCuadre } from './cuadreReporte.js';
import { padronAlCorte } from './padronCorte.js';

// Emisión de archivos oficiales (PDF / XLSX) con folio, SHA-256 y auditoría.
// La usan los Reportes Oficiales (controllers/reportesController.js) y las
// exportaciones de listados nominales (Beneficiarios, Búsqueda Avanzada, Escuelas
// y alumnos por plantel, controllers/exportacionesController.js): todo archivo que
// sale del sistema queda en reportes_emitidos y puede volver a descargarse con su
// integridad verificada desde el histórico de Reportes Oficiales.

// Carpeta privada de reportes emitidos: nunca se sirve estática; los archivos salen
// solo por GET /api/reportes/emitidos/:id/archivo (o en la respuesta de su emisión).
const DIR_POR_DEFECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/reportes');
export const REPORTES_DIR = process.env.REPORTES_DIR ? path.resolve(process.env.REPORTES_DIR) : DIR_POR_DEFECTO;
mkdirSync(REPORTES_DIR, { recursive: true });
export const rutaReporte = (archivo) => path.join(REPORTES_DIR, path.basename(archivo));

export const FORMATOS = { pdf: generarPdf, xlsx: generarXlsx };

// "AAAA-MM-DD HH:MM:SS" en la hora local del proceso de Node.
export function fechaLocal(d) {
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Valida el formato pedido ('pdf' | 'xlsx'); lanza 400 si no es válido. */
export function formatoOError(valor) {
  const formato = String(valor || '').toLowerCase();
  if (!FORMATOS[formato]) throw Object.assign(new Error('formato: use "pdf" o "xlsx"'), { status: 400 });
  return formato;
}

/**
 * Emite un archivo y lo registra en una transacción: el INSERT da el id con el que
 * se arma el folio (impreso en el archivo); luego se escribe el archivo, se guardan
 * su tamaño y SHA-256 real, y la emisión queda en la auditoría forense. Si algo
 * falla no queda fila, archivo ni evento.
 *
 * `reporte`: { tipo, prefijo, titulo, ref, columnas, horizontal? }
 * `obtenerDatos`: () => Promise<{ filas, totales, notas }> (se llama dentro de la transacción)
 * Devuelve { id, folio, formato, buffer, sha256, filas }.
 */
export async function emitir(req, { reporte, obtenerDatos, formato, ciclo, periodo = null, subtitulo = null, origen = 'emision_reporte' }) {
  const fecha = new Date();
  const archivo = `${randomUUID()}.${formato}`;
  const conn = await pool.getConnection();
  let escrito = false;
  try {
    await conn.beginTransaction();
    // creado_en explícito con la hora local del servidor: es la misma que va impresa
    // en el archivo (el contenedor de MySQL corre en UTC y NOW() no coincidiría).
    const [ins] = await conn.query(
      `INSERT INTO reportes_emitidos (tipo, formato, ciclo_escolar, archivo, generado_por, fecha_inicio, fecha_fin, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [reporte.tipo, formato, ciclo, archivo, req.user.id, periodo?.inicio ?? null, periodo?.fin ?? null, fechaLocal(fecha)]
    );
    const folio = `${reporte.prefijo}-${fecha.getFullYear()}-${String(ins.insertId).padStart(5, '0')}`;
    const datos = await obtenerDatos();
    // Si el detalle no suma los totales (o la base del padrón), se cancela todo: sin archivo,
    // sin folio y sin evento de auditoría (el rollback borra el INSERT).
    validarCuadre(reporte, datos);
    // Padrón al corte (pie de cada página): la base declarada del reporte o, en los
    // listados y en los reportes parciales (con filtros), el conteo de alumnos activos del municipio.
    const padronTotal = datos.base && !datos.parcial ? datos.base.alumnos : (await padronAlCorte(null, conn)).activos;
    const buffer = await FORMATOS[formato](reporte, datos, {
      folio, ciclo, periodo, subtitulo, fecha, autor: req.user.nombre, rol: req.user.rol, padronTotal,
    });
    await writeFile(rutaReporte(archivo), buffer, { flag: 'wx' });
    escrito = true;
    const sha256 = sha256De(buffer);
    await conn.query('UPDATE reportes_emitidos SET folio = ?, tamano_bytes = ?, sha256 = ?, filas = ? WHERE id = ?', [
      folio, buffer.length, sha256, datos.filas.length, ins.insertId,
    ]);
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ALTA',
      tabla: 'reportes_emitidos',
      registroId: ins.insertId,
      detalles: {
        referencia: `${folio} · ${reporte.titulo}`,
        origen,
        tipo: reporte.tipo,
        formato,
        ciclo_escolar: ciclo,
        ...(periodo ? { fecha_inicio: periodo.inicio, fecha_fin: periodo.fin } : {}),
        ...(subtitulo ? { filtros: subtitulo } : {}),
        filas: datos.filas.length,
        sha256,
      },
    });
    await conn.commit();
    return { id: ins.insertId, folio, formato, buffer, sha256, filas: datos.filas.length };
  } catch (err) {
    await conn.rollback();
    if (escrito) await unlink(rutaReporte(archivo)).catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/** Envía un archivo recién emitido como descarga, con su folio y SHA-256 en cabeceras. */
export function enviarEmitido(res, { id, folio, formato, buffer, sha256 }) {
  res.set({
    'Content-Type': MIME_REPORTE[formato],
    'Content-Length': buffer.length,
    'Content-Disposition': `attachment; filename="${folio}.${formato}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'X-Reporte-Id': String(id),
    'X-Reporte-Folio': folio,
    'X-Reporte-SHA256': sha256,
    // El frontend (otro origen en producción) necesita leer el nombre y el folio.
    'Access-Control-Expose-Headers': 'Content-Disposition, X-Reporte-Id, X-Reporte-Folio, X-Reporte-SHA256',
  });
  res.status(201).send(buffer);
}
