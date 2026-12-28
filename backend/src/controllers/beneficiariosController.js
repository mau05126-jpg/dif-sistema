import pool from '../db/database.js';
import { cifrarBeneficiario, descifrarBeneficiario, hashBusqueda } from '../utils/cifrado.js';
import { CURP_RE, curpDigitoValido, validarFicha } from '../services/extraccionRegistro.js';
import { actorDe, diferencias, enTransaccion, referenciaBeneficiario, registrarAuditoria } from '../services/auditoria.js';
import { ESTADOS, estadosDelFiltro, actualizarEstado, conEstado, faltantesRegistro } from '../services/estadoRegistro.js';
import { filtrosBeneficiarios } from '../services/listadosNominales.js';

// La CURP y los datos del tutor se guardan cifrados (utils/cifrado.js): se cifran
// al escribir y se descifran al responder. Toda alta, edición o baja queda en la
// bitácora de auditoría dentro de la misma transacción.

const COLUMNAS = [
  'nombre', 'apellido_paterno', 'apellido_materno', 'curp', 'fecha_nacimiento', 'genero',
  'telefono', 'direccion', 'municipio', 'estado_civil', 'nivel_socioeconomico', 'notas',
  'escuela_cct', 'escuela_nombre', 'grado', 'grupo', 'peso', 'talla',
  'tutor_nombre', 'tutor_curp', 'tutor_telefono',
];

const CURP_COMPLETA = new RegExp(`^${CURP_RE.source}$`);

// CURP del alumno y del tutor: formato oficial y dígito verificador de RENAPO.
// En una edición solo se valida la que cambia, para no bloquear la ficha de un
// alumno cargado del padrón cuya CURP histórica no pasa la verificación.
function validarCurps(datos, anterior = {}) {
  const errores = [];
  for (const [campo, etiqueta] of [['curp', 'CURP del alumno'], ['tutor_curp', 'CURP del tutor']]) {
    const valor = datos[campo];
    if (!valor || valor === anterior[campo]) continue;
    if (!CURP_COMPLETA.test(valor)) errores.push(`${campo}: la ${etiqueta} no tiene el formato oficial de 18 caracteres`);
    else if (!curpDigitoValido(valor)) errores.push(`${campo}: la ${etiqueta} no pasa el dígito verificador de RENAPO`);
  }
  if (datos.curp && datos.tutor_curp && datos.curp === datos.tutor_curp) errores.push('tutor_curp: no puede ser igual a la del alumno');
  return errores;
}

// Fecha AAAA-MM-DD que existe en el calendario (Date.parse acepta 2020-02-31),
// no futura y no anterior a 1900.
function fechaValida(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1900 && d <= new Date();
}

const LARGO_COLUMNA = { telefono: 20, estado_civil: 50, nivel_socioeconomico: 50, municipio: 255, escuela_nombre: 255, direccion: 255, notas: 5000 };
// Valores del padrón DIFEM (Masculino/Femenino), del formulario y de la CURP (H/M/X).
const GENEROS = new Set(['masculino', 'femenino', 'otro', 'h', 'm', 'x']);

// Mismas reglas que la ficha del Formato DIFEM (validarFicha: rangos de peso y talla,
// grado, teléfono del tutor, municipio, CCT) más fecha y largo de columnas. Solo se
// revisan los campos que cambian, como la CURP. Normaliza en `datos` los valores
// que la ficha convierte (talla en metros → cm, municipio oficial, teléfono).
function validarDatos(datos, anterior = {}) {
  const cambian = Object.fromEntries(
    Object.entries(datos).filter(([c, v]) => v !== null && v !== undefined && String(v) !== String(anterior[c] ?? ''))
  );
  const { curp, tutor_curp, ...resto } = cambian;
  const { ficha, errores } = validarFicha(resto, { requeridos: [] });
  for (const c of ['peso', 'talla', 'grado', 'tutor_telefono', 'municipio']) if (c in resto && c in ficha) datos[c] = ficha[c];
  if (cambian.fecha_nacimiento && !fechaValida(cambian.fecha_nacimiento)) {
    errores.push('fecha_nacimiento: use una fecha válida AAAA-MM-DD, no futura');
  }
  if (cambian.genero && !GENEROS.has(String(cambian.genero).toLowerCase())) {
    errores.push('genero: use Masculino, Femenino u Otro');
  }
  for (const [c, max] of Object.entries(LARGO_COLUMNA)) {
    if (cambian[c] && String(cambian[c]).length > max) errores.push(`${c}: máximo ${max} caracteres`);
  }
  return [...new Set(errores.filter((e) => !/^fecha_nacimiento: fecha inválida/.test(e)))];
}

const texto = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
const mayusculas = (v) => texto(v)?.toUpperCase() ?? null;

function erroresDeMysql(err, res) {
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe un beneficiario con ese CURP' });
  if (err.code === 'ER_NO_REFERENCED_ROW_2') {
    return res.status(422).json({ error: 'La escuela (CCT) no existe en el catálogo de escuelas', errores: ['escuela_cct: no existe en el catálogo'] });
  }
  throw err;
}

const MAX_PAGINA = 100;

// Resumen del padrón completo (sin filtros) para las tarjetas de Beneficiarios.
async function resumenPadron() {
  const [[r]] = await pool.query(
    `SELECT COALESCE(SUM(activo = 1), 0) AS activos,
            COUNT(DISTINCT CASE WHEN activo = 1 AND escuela_cct IS NOT NULL AND escuela_cct <> '' THEN escuela_cct END) AS plantelesActivos,
            COALESCE(SUM(activo = 1 AND curp_hash IS NOT NULL), 0) AS conCurp,
            COALESCE(SUM(activo = 0), 0) AS bajas,
            ${ESTADOS.map((e) => `COALESCE(SUM(estado_registro = '${e}'), 0) AS ${e}`).join(', ')}
       FROM beneficiarios`
  );
  const n = (v) => Number(v || 0);
  return {
    activos: n(r.activos),
    plantelesActivos: n(r.plantelesActivos),
    conCurp: n(r.conCurp),
    bajas: n(r.bajas),
    estados: Object.fromEntries(ESTADOS.map((e) => [e, n(r[e])])),
  };
}

// GET /api/beneficiarios?page=&pageSize=&q=&cct=&grado=&estado=&registro=
// Con `page` o `pageSize`, paginación y filtros en el servidor: solo se leen y
// descifran las filas de la página. Responde { total, page, pageSize, filas, resumen }.
// Sin ellos conserva la respuesta anterior (arreglo), que usan otras pantallas.
export async function list(req, res) {
  if (req.query.page !== undefined || req.query.pageSize !== undefined) return listarPagina(req, res);
  const { q, estado, registro } = req.query;
  // Default stays activo-only (existing behavior for other consumers);
  // the Beneficiarios screen passes estado=all so it can filter Activo/
  // Inactivo client-side without an extra round trip.
  let activoClause = estado === 'inactivo' ? 'activo = 0' : estado === 'all' ? '1 = 1' : 'activo = 1';
  // ?registro=preregistro|registro_completo|documentacion_entregada|baja (services/estadoRegistro.js).
  if (ESTADOS.includes(registro)) activoClause += ` AND estado_registro IN (${pool.escape(estadosDelFiltro(registro))})`;
  let rows;

  if (q) {
    // Cada palabra debe aparecer en alguno de los campos, en cualquier orden: así se
    // encuentra "JUAN LUIS LOPEZ", "LOPEZ BARTOLO JUAN" o "lópez juan". El cotejamiento
    // de la tabla (utf8mb4_0900_ai_ci) ignora mayúsculas y acentos. La CURP está
    // cifrada: se encuentra solo completa (18 caracteres), por su índice curp_hash.
    const palabras = String(q).trim().split(/\s+/).filter(Boolean).slice(0, 8);
    const campos = "CONCAT_WS(' ', nombre, apellido_paterno, apellido_materno, escuela_cct, escuela_nombre)";
    // Primero los alumnos cuyo PROPIO nombre o CURP coincide; después los que
    // coinciden por escuela.
    const delAlumno = "CONCAT_WS(' ', nombre, apellido_paterno, apellido_materno)";
    const condiciones = palabras.map((p) => [`%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, hashBusqueda(p)]);
    [rows] = await pool.query(
      `SELECT * FROM beneficiarios
       WHERE ${activoClause}
         AND ${palabras.map(() => `(${campos} LIKE ? OR curp_hash = ?)`).join(' AND ')}
       ORDER BY (${palabras.map(() => `(${delAlumno} LIKE ? OR curp_hash = ?)`).join(' AND ')}) DESC, creado_en DESC`,
      [...condiciones.flat(), ...condiciones.flat()]
    );
  } else {
    [rows] = await pool.query(`SELECT * FROM beneficiarios WHERE ${activoClause} ORDER BY creado_en DESC`);
  }

  res.json(rows.map(descifrarBeneficiario));
}

async function listarPagina(req, res) {
  const pageSize = Math.min(MAX_PAGINA, Math.max(1, Number(req.query.pageSize) || 10));
  const { where, params, orden, paramsOrden } = filtrosBeneficiarios(req.query);
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM beneficiarios b ${where}`, params);
  const paginas = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(paginas, Math.max(1, Number(req.query.page) || 1));
  const [[filas], resumen] = await Promise.all([
    pool.query(
      `SELECT b.*, e.turno, e.ruta, e.nivel
         FROM beneficiarios b LEFT JOIN escuelas e ON e.cct = b.escuela_cct
         ${where}
        ORDER BY ${orden}
        LIMIT ? OFFSET ?`,
      [...params, ...paramsOrden, pageSize, (page - 1) * pageSize]
    ),
    resumenPadron(),
  ]);
  res.json({ total: Number(total), page, pageSize, filas: filas.map(descifrarBeneficiario), resumen });
}

export async function get(req, res) {
  const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });
  const beneficiario = descifrarBeneficiario(rows[0]);
  // Datos del Formato de Pre-registro y Registro que aún faltan para el registro completo.
  res.json({ ...beneficiario, faltantes_registro: faltantesRegistro(beneficiario) });
}

export async function create(req, res) {
  const b = req.body || {};

  const faltan = ['nombre', 'apellido_paterno'].filter((c) => !texto(b[c])).map((c) => `${c}: requerido`);
  if (faltan.length) return res.status(422).json({ error: 'Nombre y apellido paterno son requeridos', errores: faltan });

  const datos = Object.fromEntries(COLUMNAS.map((c) => [c, texto(b[c])]));
  datos.curp = mayusculas(b.curp);
  datos.tutor_curp = mayusculas(b.tutor_curp);
  datos.escuela_cct = mayusculas(b.escuela_cct);
  const errores = [...validarCurps(datos), ...validarDatos(datos)];
  if (errores.length) return res.status(422).json({ error: errores[0].replace(/^\w+: /, ''), errores });

  try {
    const id = await enTransaccion(pool, async (conn) => {
      const fila = cifrarBeneficiario(datos);
      const columnas = Object.keys(fila);
      const [result] = await conn.query(
        `INSERT INTO beneficiarios (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`,
        columnas.map((c) => fila[c])
      );
      const estado = await actualizarEstado(conn, result.insertId);
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'ALTA',
        tabla: 'beneficiarios',
        registroId: result.insertId,
        detalles: { referencia: referenciaBeneficiario(datos), origen: 'formulario', cambios: conEstado(diferencias({}, datos, COLUMNAS), estado) },
      });
      return result.insertId;
    });
    const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [id]);
    res.status(201).json(descifrarBeneficiario(rows[0]));
  } catch (err) {
    return erroresDeMysql(err, res);
  }
}

export async function update(req, res) {
  const b = req.body || {};
  try {
    const resultado = await enTransaccion(pool, async (conn) => {
      const [[fila]] = await conn.query('SELECT * FROM beneficiarios WHERE id = ? FOR UPDATE', [req.params.id]);
      if (!fila) return { status: 404 };
      const anterior = descifrarBeneficiario(fila);

      // Solo los campos enviados; los demás conservan su valor.
      const datos = {};
      for (const c of COLUMNAS) if (c in b) datos[c] = texto(b[c]);
      for (const c of ['curp', 'tutor_curp', 'escuela_cct']) if (c in datos) datos[c] = mayusculas(datos[c]);
      const errores = [
        ...['nombre', 'apellido_paterno'].filter((c) => c in datos && !datos[c]).map((c) => `${c}: requerido`),
        ...validarCurps({ ...anterior, ...datos }, anterior),
        ...validarDatos(datos, anterior),
      ];
      if (errores.length) return { status: 422, errores };

      const cambios = diferencias(anterior, datos, COLUMNAS);
      if (Object.keys(cambios).length) {
        // Se reescriben solo las columnas que cambiaron (una CURP sin cambios no se recifra).
        const nuevos = cifrarBeneficiario(Object.fromEntries(Object.keys(cambios).map((c) => [c, datos[c]])));
        const columnas = Object.keys(nuevos);
        await conn.query(
          `UPDATE beneficiarios SET ${columnas.map((c) => `${c} = ?`).join(', ')}, actualizado_en = NOW() WHERE id = ?`,
          [...columnas.map((c) => nuevos[c]), fila.id]
        );
        const estado = await actualizarEstado(conn, fila.id, fila.estado_registro);
        await registrarAuditoria(conn, actorDe(req), {
          accion: 'EDICION',
          tabla: 'beneficiarios',
          registroId: fila.id,
          detalles: { referencia: referenciaBeneficiario({ ...anterior, ...datos }), origen: 'formulario', cambios: conEstado(cambios, estado) },
        });
      }
      return { status: 200 };
    });
    if (resultado.status === 404) return res.status(404).json({ error: 'Beneficiario no encontrado' });
    if (resultado.status === 422) {
      return res.status(422).json({ error: resultado.errores[0].replace(/^\w+: /, ''), errores: resultado.errores });
    }
    const [rows] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [req.params.id]);
    res.json(descifrarBeneficiario(rows[0]));
  } catch (err) {
    return erroresDeMysql(err, res);
  }
}

export async function remove(req, res) {
  const encontrado = await enTransaccion(pool, async (conn) => {
    const [[fila]] = await conn.query(
      'SELECT id, nombre, apellido_paterno, apellido_materno, activo, estado_registro FROM beneficiarios WHERE id = ? FOR UPDATE',
      [req.params.id]
    );
    if (!fila) return false;
    if (fila.activo === 1) {
      await conn.query('UPDATE beneficiarios SET activo = 0, actualizado_en = NOW() WHERE id = ?', [fila.id]);
      const estado = await actualizarEstado(conn, fila.id, fila.estado_registro);
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'BAJA',
        tabla: 'beneficiarios',
        registroId: fila.id,
        detalles: { referencia: referenciaBeneficiario(fila), cambios: conEstado({ activo: { antes: '1', despues: '0' } }, estado) },
      });
    }
    return true;
  });
  if (!encontrado) return res.status(404).json({ error: 'Beneficiario no encontrado' });
  res.status(204).end();
}

export async function casosDeBeneficiario(req, res) {
  const [existingRows] = await pool.query('SELECT id FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!existingRows[0]) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const [rows] = await pool.query('SELECT * FROM casos WHERE beneficiario_id = ? ORDER BY creado_en DESC', [
    req.params.id,
  ]);

  res.json(rows);
}
