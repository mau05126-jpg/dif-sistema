import pool from '../db/database.js';
import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';

// Catálogo de Reportes Oficiales. Cada reporte consulta el padrón real en MySQL
// (beneficiarios activos + catálogo de escuelas) en el momento de emitirse: es un
// corte a la fecha, no un histórico por ciclo, porque `beneficiarios` guarda solo
// la situación vigente de cada alumno. El ciclo escolar se usa para el expediente
// (documentos.ciclo_escolar) y para etiquetar el reporte emitido.
//
// Tipos de columna: 'texto', 'numero' (entero) y 'porcentaje' (fracción 0–1).
// `ancho` es el peso relativo de la columna en el PDF y los caracteres en Excel.

// Semáforo IMC: mismos cortes que Búsqueda Avanzada (controllers/busquedaController.js).
const IMC = 'b.peso / POW(b.talla / 100, 2)';
const CON_SOMATOMETRIA = 'b.peso IS NOT NULL AND b.talla IS NOT NULL AND b.talla > 0';

const n = (v) => Number(v) || 0;
const fraccion = (parte, total) => (total ? parte / total : 0);

async function padron(ciclo) {
  const [filas] = await pool.query(
    `SELECT e.cct, e.nombre, e.localidad, e.nivel, e.turno,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.curp_hash IS NOT NULL), 0) AS curp_completa,
            COALESCE(SUM(EXISTS (SELECT 1 FROM documentos d
                                  WHERE d.beneficiario_id = b.id AND d.categoria = ?
                                    AND d.ciclo_escolar = ? AND d.activo = 1)), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      GROUP BY e.cct
      ORDER BY e.localidad, e.nombre`,
    [DOCUMENTOS_PADRON[0].clave, ciclo]
  );
  const [[{ sinPlantel }]] = await pool.query(
    `SELECT COUNT(*) AS sinPlantel FROM beneficiarios b
      WHERE b.activo = 1 AND NOT EXISTS (SELECT 1 FROM escuelas e WHERE e.cct = b.escuela_cct)`
  );
  const datos = filas.map((f) => [f.cct, f.nombre, f.localidad, f.nivel, f.turno, n(f.alumnos), n(f.curp_completa), n(f.con_expediente)]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const alumnos = suma(5);
  const conAlumnos = datos.filter((f) => f[5] > 0).length;
  const notas = [
    `Expediente: alumnos con Formato de Registro activo en el ciclo ${ciclo}.`,
    'Con CURP: alumnos con CURP capturada (se guarda cifrada; no implica validación ante RENAPO).',
  ];
  if (n(sinPlantel)) notas.push(`${n(sinPlantel)} alumnos activos tienen un CCT que no está en el catálogo de escuelas y no aparecen en este desglose.`);
  return {
    filas: datos,
    totales: ['TOTAL', `${datos.length} planteles`, '', '', '', alumnos, suma(6), suma(7)],
    notas,
    indicador: { etiqueta: 'Matrícula registrada', valor: `${alumnos.toLocaleString('es-MX')} alumnos`, detalle: `${conAlumnos} de ${datos.length} planteles con alumnos` },
  };
}

async function grados() {
  const [filas] = await pool.query(
    `SELECT b.grado, COUNT(*) AS alumnos,
            COUNT(DISTINCT b.escuela_cct) AS planteles,
            COUNT(DISTINCT b.escuela_cct, b.grupo) AS grupos,
            SUM(b.genero = 'Femenino') AS mujeres,
            SUM(b.genero = 'Masculino') AS hombres
       FROM beneficiarios b
      WHERE b.activo = 1
      GROUP BY b.grado
      ORDER BY b.grado IS NULL OR b.grado = '', CAST(b.grado AS UNSIGNED)`
  );
  const total = filas.reduce((s, f) => s + n(f.alumnos), 0);
  const datos = filas.map((f) => [
    f.grado ? `${f.grado}°` : 'Sin grado',
    n(f.planteles), n(f.grupos), n(f.mujeres), n(f.hombres), n(f.alumnos), fraccion(n(f.alumnos), total),
  ]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  return {
    filas: datos,
    totales: ['TOTAL', '', suma(2), suma(3), suma(4), total, total ? 1 : 0],
    notas: [
      'Planteles y grupos se cuentan por grado: un plantel con varios grados aparece en cada uno.',
      'Grupos: combinaciones distintas de CCT y grupo capturadas en el padrón.',
    ],
    indicador: { etiqueta: 'Grupos activos', valor: `${suma(2).toLocaleString('es-MX')} grupos`, detalle: `${datos.length} grados con alumnos` },
  };
}

async function somatometria() {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS total,
            SUM(${CON_SOMATOMETRIA}) AS evaluados,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} < 15) AS bajo,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 15 AND ${IMC} < 20) AS normal,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 20) AS sobrepeso
       FROM beneficiarios b
      WHERE b.activo = 1`
  );
  const total = n(r.total);
  const evaluados = n(r.evaluados);
  const fila = (clasificacion, rango, alumnos, deEvaluados = true) => [
    clasificacion, rango, alumnos, deEvaluados ? fraccion(alumnos, evaluados) : '', fraccion(alumnos, total),
  ];
  return {
    filas: [
      fila('Bajo peso', 'IMC < 15.0', n(r.bajo)),
      fila('Peso normal', 'IMC 15.0 – 19.9', n(r.normal)),
      fila('Sobrepeso', 'IMC de 20.0 o más', n(r.sobrepeso)),
      fila('Sin medición', 'Sin peso o talla', total - evaluados, false),
    ],
    totales: ['TOTAL', '', total, evaluados ? 1 : 0, total ? 1 : 0],
    notas: [
      'IMC = peso (kg) / talla (m)². Cortes del semáforo del sistema (los mismos de Búsqueda Avanzada).',
      'Es un tamizaje orientativo: no sustituye la valoración IMC-para-la-edad y sexo de la OMS por personal de salud.',
      `Solo ${evaluados.toLocaleString('es-MX')} de ${total.toLocaleString('es-MX')} alumnos activos tienen peso y talla capturados.`,
    ],
    indicador: { etiqueta: 'Alumnos con medición', valor: `${evaluados} de ${total.toLocaleString('es-MX')}`, detalle: `${(fraccion(evaluados, total) * 100).toFixed(2)}% del padrón` },
  };
}

async function localidades() {
  const [filas] = await pool.query(
    `SELECT COALESCE(NULLIF(e.localidad, ''), 'Sin localidad') AS localidad,
            COUNT(DISTINCT e.cct) AS planteles,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Preescolar' THEN e.cct END) AS preescolar,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Primaria' THEN e.cct END) AS primaria,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Secundaria' THEN e.cct END) AS secundaria,
            COUNT(b.id) AS alumnos
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      GROUP BY 1
      ORDER BY alumnos DESC, localidad`
  );
  const total = filas.reduce((s, f) => s + n(f.alumnos), 0);
  const datos = filas.map((f) => [
    f.localidad, n(f.planteles), n(f.preescolar), n(f.primaria), n(f.secundaria), n(f.alumnos), fraccion(n(f.alumnos), total),
  ]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  return {
    filas: datos,
    totales: [`TOTAL (${datos.length} localidades)`, suma(1), suma(2), suma(3), suma(4), total, total ? 1 : 0],
    notas: ['Localidad y nivel según el catálogo de escuelas cargado del padrón DIFEM.'],
    indicador: { etiqueta: 'Localidades atendidas', valor: `${datos.length} localidades`, detalle: `${suma(1)} planteles en el municipio` },
  };
}

export const REPORTES = [
  {
    tipo: 'padron',
    ref: 'REP-PAD-01',
    prefijo: 'REP-PAD',
    icono: 'insert_chart',
    titulo: 'Padrón de Beneficiarios por Plantel Educativo',
    descripcion: 'Alumnos activos por CCT con localidad, nivel y turno, CURP capturada y avance del expediente digital del ciclo vigente.',
    horizontal: true,
    columnas: [
      { titulo: 'CCT', tipo: 'texto', ancho: 12 },
      { titulo: 'Escuela', tipo: 'texto', ancho: 30 },
      { titulo: 'Localidad', tipo: 'texto', ancho: 24 },
      { titulo: 'Nivel', tipo: 'texto', ancho: 11 },
      { titulo: 'Turno', tipo: 'texto', ancho: 11 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 9 },
      { titulo: 'Con CURP', tipo: 'numero', ancho: 10 },
      { titulo: 'Con expediente', tipo: 'numero', ancho: 11 },
    ],
    consultar: padron,
  },
  {
    tipo: 'grados',
    ref: 'REP-GRD-02',
    prefijo: 'REP-GRD',
    icono: 'school',
    titulo: 'Distribución de la Matrícula por Grado',
    descripcion: 'Alumnos activos por grado escolar con planteles, grupos y desglose por sexo.',
    columnas: [
      { titulo: 'Grado', tipo: 'texto', ancho: 12 },
      { titulo: 'Planteles', tipo: 'numero', ancho: 11 },
      { titulo: 'Grupos', tipo: 'numero', ancho: 10 },
      { titulo: 'Mujeres', tipo: 'numero', ancho: 10 },
      { titulo: 'Hombres', tipo: 'numero', ancho: 10 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 12 },
    ],
    consultar: grados,
  },
  {
    tipo: 'somatometria',
    ref: 'REP-NUT-03',
    prefijo: 'REP-NUT',
    icono: 'monitor_weight',
    titulo: 'Informe de Somatometría y Estado Nutricional',
    descripcion: 'Clasificación por Índice de Masa Corporal (IMC) de los alumnos con peso y talla capturados, con semáforo de tamizaje.',
    columnas: [
      { titulo: 'Clasificación', tipo: 'texto', ancho: 16 },
      { titulo: 'Rango', tipo: 'texto', ancho: 18 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: '% de evaluados', tipo: 'porcentaje', ancho: 13 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 13 },
    ],
    consultar: somatometria,
  },
  {
    tipo: 'localidades',
    ref: 'REP-LOC-04',
    prefijo: 'REP-LOC',
    icono: 'explore',
    titulo: 'Cobertura Territorial por Localidad',
    descripcion: 'Planteles por nivel educativo y alumnos atendidos en cada localidad de San Felipe del Progreso.',
    columnas: [
      { titulo: 'Localidad', tipo: 'texto', ancho: 30 },
      { titulo: 'Planteles', tipo: 'numero', ancho: 10 },
      { titulo: 'Preescolar', tipo: 'numero', ancho: 10 },
      { titulo: 'Primaria', tipo: 'numero', ancho: 10 },
      { titulo: 'Secundaria', tipo: 'numero', ancho: 10 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 12 },
    ],
    consultar: localidades,
  },
];

export function buscarReporte(tipo) {
  return REPORTES.find((r) => r.tipo === tipo) || null;
}
