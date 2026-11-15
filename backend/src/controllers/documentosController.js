import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import pool from '../db/database.js';
import {
  borrarArchivo,
  buscarDuplicadosActivos,
  describirDocumento,
  detectarTipo,
  guardarDocumento,
  rutaDocumento,
  sha256De,
} from '../utils/almacenDocumentos.js';
import { analizarFormatoRegistro } from '../services/extraccionRegistro.js';
import { CATEGORIAS_BENEFICIARIO, CATEGORIAS_ESCUELA, catalogoPublico } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe, ciclosHistoricos, validarCiclo } from '../utils/cicloEscolar.js';
import { descifrar } from '../utils/cifrado.js';
import { actorDe, enTransaccion, registrarAuditoria } from '../services/auditoria.js';
import { actualizarEstado } from '../services/estadoRegistro.js';

// Estado de registro vigente del alumno, bloqueado hasta el fin de la transacción.
async function estadoPrevio(conn, beneficiarioId) {
  if (!beneficiarioId) return null;
  const [[fila]] = await conn.query('SELECT estado_registro FROM beneficiarios WHERE id = ? FOR UPDATE', [beneficiarioId]);
  return fila?.estado_registro ?? null;
}

// Una misma tabla `documentos` para dos dueños:
//  - Beneficiario: expediente personal, UN documento vigente por categoría
//    (subir de nuevo reemplaza y la versión anterior queda como historial).
//  - Escuela (CCT): repositorio del plantel, VARIOS documentos por categoría.
// Las categorías válidas vienen del catálogo único (catalogos/tiposDocumento.js):
// el Expediente Integral del padrón (alumno y plantel) + evidencias del plantel.

// GET /api/documentos/catalogo: el frontend arma selectores y checklist con esto.
export function catalogo(req, res) {
  res.json({ ...catalogoPublico(), cicloActual: cicloEscolarDe(), ciclosHistoricos: ciclosHistoricos() });
}

const CAMPOS_PUBLICOS = `d.id, d.beneficiario_id, d.escuela_cct, d.categoria, d.ciclo_escolar, d.nombre_original, d.descripcion,
  d.mime, d.tamano_bytes, d.sha256, d.creado_en, u.nombre AS subido_por,
  CONCAT_WS(' ', b.nombre, b.apellido_paterno, b.apellido_materno) AS beneficiario_nombre, b.curp AS beneficiario_curp`;
// La CURP del alumno está cifrada en reposo: se descifra al responder.
const publico = (doc) => doc && { ...doc, beneficiario_curp: descifrar(doc.beneficiario_curp) };

// Uniones de solo lectura para mostrar quién subió el documento y de qué alumno es.
const UNIONES = 'LEFT JOIN usuarios u ON u.id = d.subido_por LEFT JOIN beneficiarios b ON b.id = d.beneficiario_id';

async function listar(columna, valor) {
  const [rows] = await pool.query(
    `SELECT ${CAMPOS_PUBLICOS}
       FROM documentos d
       ${UNIONES}
      WHERE d.${columna} = ? AND d.activo = 1
      ORDER BY d.ciclo_escolar DESC, d.creado_en DESC, d.id DESC`,
    [valor]
  );
  return rows.map(publico);
}

function validarEntrada(req, categorias) {
  const categoria = String(req.body?.categoria || '');
  if (!categorias.includes(categoria)) return { error: 'Categoría de documento no válida' };
  if (!req.file) return { error: 'Adjunte un archivo PDF, JPG o PNG' };
  const descripcion = String(req.body?.descripcion || '').trim().slice(0, 255) || null;
  // Ciclo escolar al que pertenece el documento (por omisión, el ciclo en curso).
  const { ciclo, error } = validarCiclo(req.body?.ciclo_escolar);
  if (error) return { error };
  return { categoria, descripcion, cicloEscolar: ciclo };
}

// Escribe el archivo y registra la fila en una transacción. Si `reemplazar`,
// desactiva antes la versión vigente de esa categoría para el mismo dueño Y el
// mismo ciclo escolar: los expedientes de ciclos anteriores nunca se tocan.
// `escuelaCct` guarda la escuela a la que pertenecía el alumno en ese momento,
// para que el historial no cambie aunque después cambie de plantel o de grado.
// Antes de escribir nada se rechaza (409) el mismo archivo (SHA-256) si ya está activo
// para el mismo dueño: el mismo alumno o, en la Biblioteca, el mismo plantel (que
// incluye los expedientes de sus alumnos).
async function registrar({ dueno, valor, categoria, descripcion, cicloEscolar, escuelaCct = null, file, usuarioId, actor, reemplazar }) {
  if (!detectarTipo(file.buffer)) {
    throw Object.assign(new Error('El archivo no es un PDF, JPG o PNG válido'), { status: 415 });
  }
  const [duplicado] = await buscarDuplicadosActivos(pool, sha256De(file.buffer), {
    [dueno === 'escuela_cct' ? 'escuelaCct' : 'beneficiarioId']: valor,
  });
  if (duplicado) {
    const donde = dueno === 'escuela_cct' ? `la Biblioteca del plantel ${valor}` : 'el expediente de este alumno';
    throw Object.assign(
      new Error(`Este archivo ya está en ${donde} como ${describirDocumento(duplicado)}: «${duplicado.nombre_original}». No se volvió a guardar.`),
      { status: 409, documentoExistente: duplicado.id }
    );
  }
  const guardado = await guardarDocumento(file.buffer);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const alumno = dueno === 'beneficiario_id' ? valor : null;
    const estadoAntes = await estadoPrevio(conn, alumno);
    if (reemplazar) {
      await conn.query(
        `UPDATE documentos SET activo = 0 WHERE ${dueno} = ? AND categoria = ? AND ciclo_escolar = ? AND activo = 1`,
        [valor, categoria, cicloEscolar]
      );
    }
    const columnas = [dueno, 'categoria', 'ciclo_escolar', 'nombre_original', 'descripcion', 'archivo', 'mime', 'tamano_bytes', 'sha256', 'subido_por'];
    const valores = [valor, categoria, cicloEscolar, (file.originalname || 'documento').slice(0, 255), descripcion, guardado.archivo,
      guardado.mime, guardado.tamano_bytes, guardado.sha256, usuarioId];
    if (dueno !== 'escuela_cct' && escuelaCct) {
      columnas.push('escuela_cct');
      valores.push(escuelaCct);
    }
    const [result] = await conn.query(
      `INSERT INTO documentos (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`,
      valores
    );
    // El Expediente Integral del ciclo vigente puede llevar al alumno a "documentación entregada".
    const estado = alumno ? await actualizarEstado(conn, alumno, estadoAntes) : null;
    await registrarAuditoria(conn, actor, {
      accion: 'ALTA',
      tabla: 'documentos',
      registroId: result.insertId,
      detalles: {
        referencia: (file.originalname || 'documento').slice(0, 255),
        [dueno]: valor,
        categoria,
        ciclo_escolar: cicloEscolar,
        sha256: guardado.sha256,
        reemplazo: Boolean(reemplazar),
        ...(estado ? { estado_beneficiario: estado } : {}),
      },
    });
    await conn.commit();
    const [[doc]] = await pool.query(
      `SELECT ${CAMPOS_PUBLICOS} FROM documentos d ${UNIONES} WHERE d.id = ?`,
      [result.insertId]
    );
    return publico(doc);
  } catch (err) {
    await conn.rollback();
    await borrarArchivo(guardado.archivo); // no dejar archivos huérfanos en disco
    throw err;
  } finally {
    conn.release();
  }
}

// ---- Beneficiario ----

export async function listarDeBeneficiario(req, res) {
  res.json(await listar('beneficiario_id', req.params.id));
}

export async function subirABeneficiario(req, res) {
  const entrada = validarEntrada(req, CATEGORIAS_BENEFICIARIO);
  if (entrada.error) return res.status(400).json({ error: entrada.error });

  const [[beneficiario]] = await pool.query('SELECT id, escuela_cct FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!beneficiario) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  // El CCT se toma del alumno solo si existe en el catálogo (FK documentos.escuela_cct).
  const escuelaCct = beneficiario.escuela_cct && (await escuelaPorCct(beneficiario.escuela_cct)) ? beneficiario.escuela_cct : null;
  const doc = await registrar({
    dueno: 'beneficiario_id',
    valor: beneficiario.id,
    escuelaCct,
    ...entrada,
    file: req.file,
    usuarioId: req.user.id,
    actor: actorDe(req),
    reemplazar: true,
  });
  res.status(201).json(doc);
}

// ---- Escuela (CCT) ----

async function escuelaPorCct(cct) {
  const [[escuela]] = await pool.query('SELECT cct FROM escuelas WHERE cct = ?', [String(cct || '').trim()]);
  return escuela || null;
}

// Repositorio del plantel: solo sus evidencias (documentos sin alumno). Los expedientes
// de los alumnos, aunque guarden el CCT, se consultan en su perfil o en el desglose.
export async function listarDeEscuela(req, res) {
  const escuela = await escuelaPorCct(req.params.cct);
  if (!escuela) return res.status(404).json({ error: 'Escuela no encontrada' });
  const [rows] = await pool.query(
    `SELECT ${CAMPOS_PUBLICOS}
       FROM documentos d
       ${UNIONES}
      WHERE d.escuela_cct = ? AND d.beneficiario_id IS NULL AND d.categoria IN (?) AND d.activo = 1
      ORDER BY d.ciclo_escolar DESC, d.creado_en DESC, d.id DESC`,
    [escuela.cct, CATEGORIAS_ESCUELA]
  );
  res.json(rows.map(publico));
}

export async function subirAEscuela(req, res) {
  const entrada = validarEntrada(req, CATEGORIAS_ESCUELA);
  if (entrada.error) return res.status(400).json({ error: entrada.error });

  const escuela = await escuelaPorCct(req.params.cct);
  if (!escuela) return res.status(404).json({ error: 'Escuela no encontrada' });

  const doc = await registrar({
    dueno: 'escuela_cct',
    valor: escuela.cct, // clave canónica de la tabla, aunque la URL venga en minúsculas
    ...entrada,
    file: req.file,
    usuarioId: req.user.id,
    actor: actorDe(req),
    reemplazar: false,
  });
  res.status(201).json(doc);
}

// ---- Documento individual ----

// Entrega el archivo solo a usuarios autenticados. ?descargar=1 lo fuerza como
// descarga; si no, se muestra en línea (visor del frontend).
export async function descargar(req, res) {
  const [[doc]] = await pool.query(
    'SELECT archivo, mime, tamano_bytes, nombre_original FROM documentos WHERE id = ? AND activo = 1',
    [req.params.id]
  );
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });

  const disposicion = req.query.descargar === '1' ? 'attachment' : 'inline';
  res.set({
    'Content-Type': doc.mime,
    'Content-Length': doc.tamano_bytes,
    'Content-Disposition': `${disposicion}; filename*=UTF-8''${encodeURIComponent(doc.nombre_original)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });

  createReadStream(rutaDocumento(doc.archivo))
    .on('error', (err) => {
      console.error(`[dif] Archivo de documento ${req.params.id} no disponible:`, err.code);
      if (!res.headersSent) res.status(410).json({ error: 'El archivo ya no está disponible en el servidor' });
      else res.destroy(err);
    })
    .pipe(res);
}

// ---- Análisis del "Formato de Registro de Posible Persona Beneficiaria" ----
// Solo lectura: no guarda nada ni modifica tablas. Devuelve un checklist con lo
// extraído para que el operador lo revise antes de autocompletar la ficha.

async function escuelaDelCatalogo(cct) {
  const [[escuela]] = await pool.query('SELECT cct, nombre FROM escuelas WHERE cct = ?', [cct]);
  return escuela || null;
}

// POST /api/documentos/analizar-registro (multipart, campo "archivo"): analiza sin almacenar.
export async function analizarRegistro(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Adjunte el formato de registro en PDF' });
  if (detectarTipo(req.file.buffer)?.mime !== 'application/pdf') {
    return res.status(415).json({ error: 'El análisis solo acepta archivos PDF' });
  }
  const analisis = await analizarFormatoRegistro(req.file.buffer, { escuelaPorCct: escuelaDelCatalogo });
  res.json({ documento: { id: null, nombre_original: req.file.originalname, almacenado: false }, ...analisis });
}

// GET /api/documentos/:id/analisis: analiza un PDF ya guardado en `documentos`.
export async function analizarDocumento(req, res) {
  const [[doc]] = await pool.query(
    'SELECT id, beneficiario_id, escuela_cct, categoria, nombre_original, archivo, mime FROM documentos WHERE id = ? AND activo = 1',
    [req.params.id]
  );
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  if (doc.mime !== 'application/pdf') return res.status(415).json({ error: 'El análisis solo aplica a documentos PDF' });

  let buffer;
  try {
    buffer = await readFile(rutaDocumento(doc.archivo));
  } catch {
    return res.status(410).json({ error: 'El archivo ya no está disponible en el servidor' });
  }
  const analisis = await analizarFormatoRegistro(buffer, { escuelaPorCct: escuelaDelCatalogo });
  const { archivo, ...publico } = doc;
  res.json({ documento: { ...publico, almacenado: true }, ...analisis });
}

// Baja lógica: el registro y el archivo se conservan como historial.
export async function eliminar(req, res) {
  const retirado = await enTransaccion(pool, async (conn) => {
    const [[doc]] = await conn.query(
      'SELECT id, beneficiario_id, escuela_cct, categoria, ciclo_escolar, nombre_original, sha256 FROM documentos WHERE id = ? AND activo = 1 FOR UPDATE',
      [req.params.id]
    );
    if (!doc) return false;
    const estadoAntes = await estadoPrevio(conn, doc.beneficiario_id);
    await conn.query('UPDATE documentos SET activo = 0 WHERE id = ?', [doc.id]);
    // Retirar el expediente del ciclo vigente regresa al alumno a "registro completo".
    const estado = doc.beneficiario_id ? await actualizarEstado(conn, doc.beneficiario_id, estadoAntes) : null;
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ELIMINACION',
      tabla: 'documentos',
      registroId: doc.id,
      detalles: {
        referencia: doc.nombre_original,
        beneficiario_id: doc.beneficiario_id,
        escuela_cct: doc.escuela_cct,
        categoria: doc.categoria,
        ciclo_escolar: doc.ciclo_escolar,
        sha256: doc.sha256,
        cambios: { activo: { antes: '1', despues: '0' } },
        ...(estado ? { estado_beneficiario: estado } : {}),
      },
    });
    return true;
  });
  if (!retirado) return res.status(404).json({ error: 'Documento no encontrado' });
  res.status(204).end();
}
