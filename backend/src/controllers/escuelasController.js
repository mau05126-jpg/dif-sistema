import pool from '../db/database.js';
import { CATEGORIAS_ESCUELA, CATEGORIAS_HISTORICAS, DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';
import { descifrar } from '../utils/cifrado.js';
import { actorDe, diferencias, enTransaccion, registrarAuditoria } from '../services/auditoria.js';

// Clave de Centro de Trabajo de la SEP: entidad (2 dígitos), clasificación y tipo
// (3 letras), número progresivo (4 dígitos) y verificador (letra o dígito).
export const CCT_RE = /^[0-9]{2}[A-Z]{3}[0-9]{4}[A-Z0-9]$/;

// Valores admitidos en el alta y la edición manual: los mismos que trae el padrón del DIFEM.
const OPCIONES = {
  nivel: ['Preescolar', 'Primaria', 'Secundaria'],
  turno: ['Matutino', 'Vespertino', 'Tiempo Completo'],
  sostenimiento: ['Federal', 'Estatal', 'Conafe'],
  marginacion: ['Muy bajo', 'Bajo', 'Medio', 'Alto', 'Muy alto'],
};
const REQUERIDOS = ['nombre', 'localidad', 'nivel', 'turno'];
const ETIQUETAS = {
  nombre: 'El nombre del plantel',
  localidad: 'La localidad',
  ruta: 'La ruta de distribución',
  nivel: 'El nivel escolar',
  turno: 'El turno',
  sostenimiento: 'El sostenimiento',
  marginacion: 'La marginación',
};
// Campos que se capturan a mano. num_beneficiarios y folio son del padrón y no se editan.
// `ruta` (ruta de distribución) es opcional: no viene en el padrón DIFEM, se asigna aquí.
const EDITABLES = ['nombre', 'localidad', 'ruta', 'nivel', 'turno', 'sostenimiento', 'marginacion'];
const LARGO_MAXIMO = { ruta: 50 };

const texto = (v) => {
  const t = String(v ?? '').trim().replace(/\s+/g, ' ');
  return t === '' ? null : t;
};

// Normaliza y valida los campos enviados. Con `parcial` (edición) solo revisa los
// que vienen en el cuerpo; en el alta, los requeridos deben estar todos.
function validarEscuela(cuerpo, { parcial = false } = {}) {
  const datos = {};
  const errores = [];
  for (const campo of EDITABLES) {
    if (parcial && !(campo in cuerpo)) continue;
    const valor = texto(cuerpo[campo]);
    if (!valor) {
      if (REQUERIDOS.includes(campo)) errores.push(`${campo}: Falta capturar ${ETIQUETAS[campo].toLowerCase()}`);
      datos[campo] = null;
      continue;
    }
    if (OPCIONES[campo] && !OPCIONES[campo].includes(valor)) {
      errores.push(`${campo}: ${ETIQUETAS[campo]} debe ser ${OPCIONES[campo].join(', ')}`);
    } else if (valor.length > (LARGO_MAXIMO[campo] || 255)) {
      errores.push(`${campo}: ${ETIQUETAS[campo]} admite máximo ${LARGO_MAXIMO[campo] || 255} caracteres`);
    }
    datos[campo] = campo === 'ruta' ? valor.toUpperCase() : valor;
  }
  return { datos, errores };
}

const errorValidacion = (res, errores) => res.status(422).json({ error: errores[0].replace(/^\w+: /, ''), errores });

async function escuelaPorCct(cct) {
  const [[fila]] = await pool.query(
    `SELECT e.*, (SELECT COUNT(*) FROM beneficiarios b WHERE b.escuela_cct = e.cct AND b.activo = 1) AS beneficiarios_activos,
            (SELECT COUNT(*) FROM documentos d
              WHERE d.escuela_cct = e.cct AND d.beneficiario_id IS NULL AND d.categoria IN (?) AND d.activo = 1) AS documentos
       FROM escuelas e WHERE e.cct = ?`,
    [CATEGORIAS_ESCUELA, cct]
  );
  return fila || null;
}

// POST /api/escuelas — alta manual de un plantel que aún no viene en el padrón.
export async function crear(req, res) {
  const cct = String(req.body?.cct || '').trim().toUpperCase();
  const { datos, errores } = validarEscuela(req.body || {});
  if (!CCT_RE.test(cct)) errores.unshift('cct: La clave CCT debe tener el formato SEP de 10 caracteres (p. ej. 15DPR1234X)');
  if (errores.length) return errorValidacion(res, errores);

  try {
    await enTransaccion(pool, async (conn) => {
      const fila = { cct, ...datos };
      const columnas = Object.keys(fila);
      await conn.query(
        `INSERT INTO escuelas (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`,
        columnas.map((c) => fila[c])
      );
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'ALTA',
        tabla: 'escuelas',
        registroId: cct,
        detalles: { referencia: datos.nombre, origen: 'alta_manual', cambios: diferencias({}, fila, ['cct', ...EDITABLES]) },
      });
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: `El CCT ${cct} ya está registrado en el catálogo` });
    throw err;
  }
  res.status(201).json(await escuelaPorCct(cct));
}

// PUT /api/escuelas/:cct — edición de los datos del plantel. La clave CCT no se
// cambia: es el identificador con el que se archivan alumnos y documentos.
// Si cambia el nombre, se actualiza también la copia en beneficiarios.escuela_nombre.
export async function actualizar(req, res) {
  const cct = String(req.params.cct || '').trim().toUpperCase();
  const cuerpo = req.body || {};
  if (cuerpo.cct !== undefined && String(cuerpo.cct).trim().toUpperCase() !== cct) {
    return errorValidacion(res, ['cct: La clave CCT no se puede modificar']);
  }
  const { datos, errores } = validarEscuela(cuerpo, { parcial: true });
  if (errores.length) return errorValidacion(res, errores);

  const resultado = await enTransaccion(pool, async (conn) => {
    const [[anterior]] = await conn.query('SELECT * FROM escuelas WHERE cct = ? FOR UPDATE', [cct]);
    if (!anterior) return { status: 404 };
    const cambios = diferencias(anterior, datos, EDITABLES);
    const campos = Object.keys(cambios);
    if (!campos.length) return { sinCambios: true };

    await conn.query(`UPDATE escuelas SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE cct = ?`, [...campos.map((c) => datos[c]), cct]);
    let alumnosActualizados = 0;
    if (cambios.nombre) {
      const [r] = await conn.query('UPDATE beneficiarios SET escuela_nombre = ? WHERE escuela_cct = ?', [datos.nombre, cct]);
      alumnosActualizados = r.affectedRows;
    }
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'EDICION',
      tabla: 'escuelas',
      registroId: cct,
      detalles: {
        referencia: datos.nombre || anterior.nombre,
        origen: 'edicion_manual',
        cambios,
        ...(alumnosActualizados ? { alumnos_actualizados: alumnosActualizados } : {}),
      },
    });
    return {};
  });
  if (resultado.status === 404) return res.status(404).json({ error: `El CCT ${cct} no existe en el catálogo de escuelas` });
  res.json(await escuelaPorCct(cct));
}

// Catálogo de planteles (tabla `escuelas`, alimentada por la carga del padrón)
// con el número de beneficiarios activos del sistema en cada uno y el de sus
// evidencias de plantel (los expedientes de alumnos no cuentan aquí). La relación
// con `beneficiarios` es por el valor de la clave CCT (escuela_cct = cct); el
// cotejamiento utf8mb4_0900_ai_ci hace la búsqueda insensible a mayúsculas.
export async function list(req, res) {
  res.json(await consultarEscuelas(req.query));
}

/**
 * Catálogo con conteos. q busca en CCT, nombre, localidad y ruta; nivel, turno,
 * sostenimiento y ruta filtran por valor exacto ("sin_ruta" = planteles sin ruta).
 */
export async function consultarEscuelas({ q: busqueda = '', ruta: rutaFiltro = '', ...exactos } = {}) {
  const q = String(busqueda || '').trim();
  const ruta = String(rutaFiltro || '').trim();
  const like = `%${q}%`;
  const where = [];
  const params = [];
  if (q) {
    where.push('(e.cct LIKE ? OR e.nombre LIKE ? OR e.localidad LIKE ? OR e.ruta LIKE ?)');
    params.push(like, like, like, like);
  }
  for (const campo of ['nivel', 'turno', 'sostenimiento']) {
    const valor = String(exactos[campo] || '').trim();
    if (valor) {
      where.push(`e.${campo} = ?`);
      params.push(valor);
    }
  }
  if (ruta === 'sin_ruta') where.push("(e.ruta IS NULL OR TRIM(e.ruta) = '')");
  else if (ruta) {
    where.push('e.ruta = ?');
    params.push(ruta);
  }
  const [rows] = await pool.query(
    `SELECT e.*, COUNT(b.id) AS beneficiarios_activos,
            (SELECT COUNT(*) FROM documentos d
              WHERE d.escuela_cct = e.cct AND d.beneficiario_id IS NULL AND d.categoria IN (?) AND d.activo = 1) AS documentos
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      GROUP BY e.cct
      ORDER BY e.nombre`,
    [CATEGORIAS_ESCUELA, ...params]
  );
  return rows;
}

// GET /api/escuelas/:cct/alumnos?ciclo=AAAA-AAAA
// Desglose del plantel en la Biblioteca Digital: TODOS sus alumnos activos (los que el
// padrón o el Registro por PDF ligaron a este CCT en beneficiarios.escuela_cct) con el
// estado de su Expediente Integral en el ciclo consultado. El expediente se busca por
// alumno (no por el CCT del archivo), así que se ve aunque se haya archivado cuando el
// alumno estaba en otro plantel; `expediente.escuela_cct` dice dónde quedó archivado.
export async function alumnos(req, res) {
  const resultado = await consultarAlumnos(req.params.cct, req.query.ciclo);
  if (resultado.status) return res.status(resultado.status).json({ error: resultado.error });
  res.json(resultado);
}

/** Lista nominal del plantel con su expediente del ciclo; { status, error } si no procede. */
export async function consultarAlumnos(cctPedido, cicloPedido) {
  const cct = String(cctPedido || '').trim().toUpperCase();
  const [[escuela]] = await pool.query('SELECT cct, nombre, localidad, ruta, turno, nivel FROM escuelas WHERE cct = ?', [cct]);
  if (!escuela) return { status: 404, error: `El CCT ${cct} no existe en el catálogo de escuelas` };

  const ciclo = String(cicloPedido || '').trim() || cicloEscolarDe();
  if (!/^\d{4}-\d{4}$/.test(ciclo)) return { status: 400, error: 'ciclo: formato AAAA-AAAA (p. ej. 2026-2027)' };

  // Categorías que forman el expediente del padrón: la vigente y las retiradas (archivos anteriores).
  const categorias = [...DOCUMENTOS_PADRON.map((d) => d.clave), ...CATEGORIAS_HISTORICAS.map((c) => c.clave)];
  const [filas] = await pool.query(
    `SELECT b.id, b.curp, b.nombre, b.apellido_paterno, b.apellido_materno, b.grado, b.grupo, b.estado_registro,
            d.id AS doc_id, d.categoria, d.nombre_original, d.mime, d.tamano_bytes, d.creado_en,
            d.ciclo_escolar, d.escuela_cct AS doc_cct, d.sha256, u.nombre AS subido_por
       FROM beneficiarios b
       LEFT JOIN documentos d ON d.id = (
              SELECT d2.id FROM documentos d2
               WHERE d2.beneficiario_id = b.id AND d2.ciclo_escolar = ? AND d2.activo = 1 AND d2.categoria IN (?)
               ORDER BY d2.categoria = ? DESC, d2.id DESC
               LIMIT 1)
       LEFT JOIN usuarios u ON u.id = d.subido_por
      WHERE b.escuela_cct = ? AND b.activo = 1
      ORDER BY b.grado IS NULL, CAST(b.grado AS UNSIGNED), b.grupo, b.apellido_paterno, b.apellido_materno, b.nombre`,
    [ciclo, categorias, DOCUMENTOS_PADRON[0].clave, cct]
  );
  // `expediente` trae los mismos campos que el visor de documentos (VisorDocumento).
  const lista = filas.map(({ doc_id, categoria, nombre_original, mime, tamano_bytes, creado_en, ciclo_escolar, doc_cct, sha256, subido_por, ...b }) => ({
    ...b,
    curp: descifrar(b.curp),
    expediente: doc_id
      ? { id: doc_id, categoria, nombre_original, mime, tamano_bytes, creado_en, ciclo_escolar, escuela_cct: doc_cct, sha256, subido_por }
      : null,
  }));
  const conExpediente = lista.filter((a) => a.expediente).length;
  return {
    cct, escuela: escuela.nombre, plantel: escuela, ciclo,
    total: lista.length, conExpediente, pendientes: lista.length - conExpediente, alumnos: lista,
  };
}

// DELETE /api/escuelas/:cct — elimina un plantel del catálogo (solo Administrador).
// Solo procede si el plantel no tiene historial: ningún alumno (activo o dado de
// baja; la llave foránea beneficiarios→escuelas es ON DELETE RESTRICT) y ningún
// documento (documentos→escuelas es ON DELETE CASCADE, así que se revisa aquí para
// no borrar evidencias ni expedientes). Es el caso de un CCT capturado por error.
// La auditoría conserva todos sus datos, de modo que el borrado es rastreable.
// Si el CCT viene en una carga posterior del padrón DIFEM, vuelve a darse de alta.
export async function eliminar(req, res) {
  const cct = String(req.params.cct || '').trim().toUpperCase();
  const resultado = await enTransaccion(pool, async (conn) => {
    const [[escuela]] = await conn.query('SELECT * FROM escuelas WHERE cct = ? FOR UPDATE', [cct]);
    if (!escuela) return { status: 404, error: `El CCT ${cct} no existe en el catálogo de escuelas` };
    const [[{ alumnos, activos }]] = await conn.query(
      'SELECT COUNT(*) AS alumnos, COALESCE(SUM(activo = 1), 0) AS activos FROM beneficiarios WHERE escuela_cct = ?',
      [cct]
    );
    const [[{ documentos }]] = await conn.query('SELECT COUNT(*) AS documentos FROM documentos WHERE escuela_cct = ?', [cct]);
    if (Number(alumnos) || Number(documentos)) {
      const motivos = [];
      if (Number(alumnos)) motivos.push(`${alumnos} alumno(s) (${activos} activo(s), ${alumnos - activos} dado(s) de baja)`);
      if (Number(documentos)) motivos.push(`${documentos} documento(s) o evidencia(s), incluido el historial`);
      return {
        status: 409,
        error:
          `No se puede eliminar el CCT ${cct}: tiene ${motivos.join(' y ')}. ` +
          (Number(alumnos)
            ? 'Reasigne a los alumnos a otro plantel antes de eliminarlo.'
            : 'Un plantel con documentos se conserva para no perder el historial del expediente.'),
        bloqueo: { alumnos: Number(alumnos), activos: Number(activos), documentos: Number(documentos) },
      };
    }
    await conn.query('DELETE FROM escuelas WHERE cct = ?', [cct]);
    // Todos los datos del plantel quedan como "antes" del borrado.
    const cambios = Object.fromEntries(
      ['nombre', 'localidad', 'ruta', 'nivel', 'turno', 'sostenimiento', 'marginacion', 'num_beneficiarios', 'folio']
        .filter((c) => escuela[c] !== null && escuela[c] !== undefined && escuela[c] !== '')
        .map((c) => [c, { antes: String(escuela[c]), despues: null }])
    );
    await registrarAuditoria(conn, actorDe(req), {
      accion: 'ELIMINACION',
      tabla: 'escuelas',
      registroId: cct,
      detalles: { referencia: escuela.nombre, origen: 'eliminacion_plantel', cambios },
    });
    return { status: 204 };
  });
  if (resultado.status !== 204) {
    const { status, ...cuerpo } = resultado;
    return res.status(status).json(cuerpo);
  }
  res.status(204).end();
}
