import pool from '../db/database.js';
import { descifrarBeneficiario, hashBusqueda } from '../utils/cifrado.js';
import { CATEGORIAS_HISTORICAS, DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';
import { ESTADOS } from '../services/estadoRegistro.js';

// GET /api/beneficiarios/busqueda — Búsqueda Avanzada sobre el padrón REAL
// (beneficiarios + escuelas + documentos). Todos los filtros son opcionales:
//   q            nombre(s), apellidos o CURP; por palabras, en cualquier orden y sin
//                distinguir acentos (cotejamiento utf8mb4_0900_ai_ci)
//   cct          clave del plantel
//   nivel        escuelas.nivel (Preescolar | Primaria | Secundaria)
//   turno        escuelas.turno (Matutino | Vespertino)
//   localidad    escuelas.localidad
//   ruta         escuelas.ruta (ruta de distribución capturada en Escuelas; no viene
//                en el padrón DIFEM). "sin_ruta" = planteles sin ruta asignada.
//   grados      lista separada por comas (1,2,3)
//   estatus      activo (por omisión) | inactivo | todos
//   ciclo        AAAA-AAAA (por omisión el vigente): ciclo del expediente consultado
//   expediente   todos (por omisión) | con | sin  — Expediente Integral activo en `ciclo`
//   registro     lista separada por comas de estados de registro (preregistro,
//                registro_completo, documentacion_entregada, baja); el estado es
//                siempre el del ciclo vigente (services/estadoRegistro.js)
//   pesoMin/pesoMax/tallaMin/tallaMax  solo si se envían: exigen somatometría registrada
//   page, pageSize (máx. 100; pageSize=todos devuelve todo, para exportar)
// Responde { total, page, pageSize, ciclo, filas, resumen }. El resumen (IMC y
// expedientes) se calcula sobre TODO el resultado filtrado, no solo sobre la página.

// Semáforo IMC de la pantalla (mismos cortes que el frontend): < 15 bajo peso,
// >= 20 sobrepeso, intermedio normal. Solo cuenta a quien tiene peso y talla.
const IMC = 'b.peso / POW(b.talla / 100, 2)';
const CON_SOMATOMETRIA = 'b.peso IS NOT NULL AND b.talla IS NOT NULL AND b.talla > 0';

const MAX_PAGINA = 100;
export const MAX_EXPORTAR = 20000;

const numero = (v) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

export const SIN_RUTA = 'sin_ruta';

/**
 * Arma el FROM/WHERE de la búsqueda a partir de los filtros (query o body).
 * Devuelve { error } o { ciclo, desde, paramsDesde }. Lo usan la búsqueda paginada
 * y la exportación a PDF/XLSX (controllers/exportacionesController.js).
 */
export function prepararBusqueda(p = {}) {
  const ciclo = String(p.ciclo || '').trim() || cicloEscolarDe();
  if (!/^\d{4}-\d{4}$/.test(ciclo)) return { error: 'ciclo: formato AAAA-AAAA (p. ej. 2026-2027)' };

  const where = [];
  const params = [];

  const estatus = ['activo', 'inactivo', 'todos'].includes(p.estatus) ? p.estatus : 'activo';
  if (estatus !== 'todos') where.push(`b.activo = ${estatus === 'activo' ? 1 : 0}`);

  const palabras = String(p.q || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  // La CURP está cifrada en reposo: se encuentra completa (18 caracteres) por su
  // índice curp_hash; el nombre, por coincidencia parcial.
  for (const w of palabras) {
    where.push("(CONCAT_WS(' ', b.nombre, b.apellido_paterno, b.apellido_materno) LIKE ? OR b.curp_hash = ?)");
    params.push(`%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, hashBusqueda(w));
  }

  for (const [campo, columna] of [['cct', 'b.escuela_cct'], ['nivel', 'e.nivel'], ['turno', 'e.turno'], ['localidad', 'e.localidad']]) {
    const valor = String(p[campo] || '').trim();
    if (valor) {
      where.push(`${columna} = ?`);
      params.push(valor);
    }
  }
  const ruta = String(p.ruta || '').trim();
  if (ruta === SIN_RUTA) where.push("(e.ruta IS NULL OR TRIM(e.ruta) = '')");
  else if (ruta) {
    where.push('e.ruta = ?');
    params.push(ruta);
  }

  const grados = String(p.grados || '').split(',').map((g) => g.trim()).filter((g) => /^\d{1,2}$/.test(g));
  if (grados.length) {
    where.push('b.grado IN (?)');
    params.push(grados);
  }

  const [pesoMin, pesoMax, tallaMin, tallaMax] = [p.pesoMin, p.pesoMax, p.tallaMin, p.tallaMax].map(numero);
  if ([pesoMin, pesoMax, tallaMin, tallaMax].some((v) => v !== null)) {
    where.push(CON_SOMATOMETRIA);
    for (const [valor, condicion] of [[pesoMin, 'b.peso >= ?'], [pesoMax, 'b.peso <= ?'], [tallaMin, 'b.talla >= ?'], [tallaMax, 'b.talla <= ?']]) {
      if (valor === null) continue;
      where.push(condicion);
      params.push(valor);
    }
  }

  const estados = String(p.registro || '').split(',').map((e) => e.trim()).filter((e) => ESTADOS.includes(e));
  if (estados.length) {
    where.push('b.estado_registro IN (?)');
    params.push(estados);
  }

  if (p.expediente === 'con') where.push('d.id IS NOT NULL');
  if (p.expediente === 'sin') where.push('d.id IS NULL');

  // Expediente Integral del ciclo (o un archivo anterior de categoría retirada).
  const categorias = [...DOCUMENTOS_PADRON.map((d) => d.clave), ...CATEGORIAS_HISTORICAS.map((c) => c.clave)];
  const desde = `FROM beneficiarios b
    LEFT JOIN escuelas e ON e.cct = b.escuela_cct
    LEFT JOIN documentos d ON d.id = (
      SELECT d2.id FROM documentos d2
       WHERE d2.beneficiario_id = b.id AND d2.ciclo_escolar = ? AND d2.activo = 1 AND d2.categoria IN (?)
       ORDER BY d2.categoria = ? DESC, d2.id DESC
       LIMIT 1)
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const paramsDesde = [ciclo, categorias, DOCUMENTOS_PADRON[0].clave, ...params];
  return { ciclo, desde, paramsDesde };
}

// Columnas de cada fila del resultado (búsqueda y exportación).
export const COLUMNAS_RESULTADO = `b.id, b.curp, b.nombre, b.apellido_paterno, b.apellido_materno, b.fecha_nacimiento, b.genero,
            b.grado, b.grupo, b.peso, b.talla, b.tutor_nombre, b.activo, b.estado_registro, b.escuela_cct,
            COALESCE(e.nombre, b.escuela_nombre) AS escuela_nombre, e.nivel, e.turno, e.localidad, e.ruta,
            IF(${CON_SOMATOMETRIA}, ROUND(${IMC}, 1), NULL) AS imc,
            d.id AS expediente_id, d.creado_en AS expediente_fecha`;
export const ORDEN_RESULTADO = 'b.apellido_paterno, b.apellido_materno, b.nombre, b.id';

export async function buscar(req, res) {
  const p = req.query;
  const consulta = prepararBusqueda(p);
  if (consulta.error) return res.status(400).json({ error: consulta.error });
  const { ciclo, desde, paramsDesde } = consulta;

  const exportar = p.pageSize === 'todos';
  const pageSize = exportar ? MAX_EXPORTAR : Math.min(MAX_PAGINA, Math.max(1, Number(p.pageSize) || 10));
  const page = exportar ? 1 : Math.max(1, Number(p.page) || 1);

  // Resumen (sobre todo el resultado filtrado) y página: dos consultas independientes, en paralelo.
  const [[[resumen]], [filas]] = await Promise.all([
    pool.query(
    `SELECT COUNT(*) AS total,
            SUM(d.id IS NOT NULL) AS conExpediente,
            SUM(${CON_SOMATOMETRIA}) AS conSomatometria,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} < 15) AS bajo,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 15 AND ${IMC} < 20) AS normal,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 20) AS sobrepeso,
            ${ESTADOS.map((e) => `SUM(b.estado_registro = '${e}') AS ${e}`).join(', ')}
       ${desde}`,
    paramsDesde
    ),
    pool.query(
    `SELECT ${COLUMNAS_RESULTADO}
       ${desde}
      ORDER BY ${ORDEN_RESULTADO}
      LIMIT ? OFFSET ?`,
    [...paramsDesde, pageSize, (page - 1) * pageSize]
    ),
  ]);

  const n = (v) => Number(v || 0);
  res.json({
    total: n(resumen.total),
    page,
    pageSize,
    ciclo,
    filas: filas.map(descifrarBeneficiario),
    resumen: {
      conExpediente: n(resumen.conExpediente),
      conSomatometria: n(resumen.conSomatometria),
      bajo: n(resumen.bajo),
      normal: n(resumen.normal),
      sobrepeso: n(resumen.sobrepeso),
      estados: Object.fromEntries(ESTADOS.map((e) => [e, n(resumen[e])])),
    },
  });
}

// GET /api/beneficiarios/busqueda/opciones — valores reales para los filtros.
export async function opciones(req, res) {
  const [[niveles], [turnos], [localidades], [grados], [[medidas]], [rutas], [[{ sinRuta }]]] = await Promise.all([
    pool.query("SELECT DISTINCT nivel FROM escuelas WHERE nivel IS NOT NULL AND nivel <> '' ORDER BY nivel"),
    pool.query("SELECT DISTINCT turno FROM escuelas WHERE turno IS NOT NULL AND turno <> '' ORDER BY turno"),
    pool.query("SELECT DISTINCT localidad FROM escuelas WHERE localidad IS NOT NULL AND localidad <> '' ORDER BY localidad"),
    pool.query("SELECT DISTINCT grado FROM beneficiarios WHERE grado IS NOT NULL AND grado <> '' ORDER BY CAST(grado AS UNSIGNED)"),
    pool.query(
      `SELECT FLOOR(MIN(peso)) AS pesoMin, CEIL(MAX(peso)) AS pesoMax, FLOOR(MIN(talla)) AS tallaMin, CEIL(MAX(talla)) AS tallaMax,
              SUM(${CON_SOMATOMETRIA.replace(/b\./g, '')}) AS conSomatometria
         FROM beneficiarios`
    ),
    pool.query("SELECT DISTINCT ruta FROM escuelas WHERE ruta IS NOT NULL AND TRIM(ruta) <> '' ORDER BY ruta"),
    pool.query("SELECT COUNT(*) AS sinRuta FROM escuelas WHERE ruta IS NULL OR TRIM(ruta) = ''"),
  ]);
  res.json({
    niveles: niveles.map((r) => r.nivel),
    turnos: turnos.map((r) => r.turno),
    localidades: localidades.map((r) => r.localidad),
    rutas: rutas.map((r) => r.ruta),
    plantelesSinRuta: Number(sinRuta || 0),
    grados: grados.map((r) => r.grado),
    medidas: {
      pesoMin: medidas.pesoMin === null ? null : Number(medidas.pesoMin),
      pesoMax: medidas.pesoMax === null ? null : Number(medidas.pesoMax),
      tallaMin: medidas.tallaMin === null ? null : Number(medidas.tallaMin),
      tallaMax: medidas.tallaMax === null ? null : Number(medidas.tallaMax),
      conSomatometria: Number(medidas.conSomatometria || 0),
    },
    cicloActual: cicloEscolarDe(),
  });
}
