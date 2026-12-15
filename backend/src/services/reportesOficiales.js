import pool from '../db/database.js';
import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe, rangoDeCiclo } from '../utils/cicloEscolar.js';
import { repartirFracciones } from './cuadreReporte.js';
import { padronAlCorte, SIN_PLANTEL } from './padronCorte.js';

// Catálogo de Reportes Oficiales. Cada reporte consulta el padrón real en MySQL
// (beneficiarios activos + catálogo de escuelas) en el momento de emitirse: la
// MATRÍCULA es siempre el corte vigente, porque `beneficiarios` guarda solo la
// situación actual de cada alumno (no hay foto del padrón por ciclo). El ciclo
// escolar elegido (vigente o uno histórico, utils/cicloEscolar.js) sí cambia el
// avance del EXPEDIENTE (documentos.ciclo_escolar) en los reportes con
// `porCiclo: true`, y etiqueta el reporte emitido.
//
// Base única: todos los reportes de matrícula suman el mismo total, el padrón al corte
// (services/padronCorte.js). Los alumnos cuyo CCT no está en el catálogo de escuelas van
// en el renglón "Sin plantel en catálogo". Cada reporte declara su `base` y la emisión
// verifica que el detalle la sume (services/cuadreReporte.js); los "% del padrón" se
// redondean por mayor residuo para sumar exactamente 100.0%.
//
// Tipos de columna: 'texto', 'numero' (entero) y 'porcentaje' (fracción 0–1).
// `ancho` es el peso relativo de la columna en el PDF y los caracteres en Excel.

// Semáforo IMC: mismos cortes que Búsqueda Avanzada (controllers/busquedaController.js).
const IMC = 'b.peso / POW(b.talla / 100, 2)';
const CON_SOMATOMETRIA = 'b.peso IS NOT NULL AND b.talla IS NOT NULL AND b.talla > 0';

const n = (v) => Number(v) || 0;
const fraccion = (parte, total) => (total ? parte / total : 0);

// Nota que aclara qué cambia con el ciclo cuando se consulta uno histórico.
function notaCiclo(ciclo) {
  return ciclo === cicloEscolarDe()
    ? null
    : `Ciclo histórico ${ciclo}: el expediente es el archivado en ese ciclo; la matrícula, el turno y el plantel son el corte vigente del padrón (el sistema no conserva matrícula por ciclo).`;
}

// Periodo opcional (rango de fechas, ambas incluidas) sobre una columna DATETIME.
const EN_PERIODO = (columna) => `${columna} >= ? AND ${columna} < DATE_ADD(?, INTERVAL 1 DAY)`;
const fechaCorta = (iso) => iso.split('-').reverse().join('/');
const textoPeriodo = (p) => `del ${fechaCorta(p.inicio)} al ${fechaCorta(p.fin)}`;

// Expediente Integral activo del alumno `b` en el ciclo; con periodo, además entregado
// (documentos.creado_en) dentro del rango. Devuelve { sql, params }.
function conExpediente(ciclo, periodo) {
  return {
    sql: `EXISTS (SELECT 1 FROM documentos d
     WHERE d.beneficiario_id = b.id AND d.categoria = '${DOCUMENTOS_PADRON[0].clave}'
       AND d.ciclo_escolar = ? AND d.activo = 1${periodo ? ` AND ${EN_PERIODO('d.creado_en')}` : ''})`,
    params: periodo ? [ciclo, periodo.inicio, periodo.fin] : [ciclo],
  };
}

const notaExpediente = (ciclo, periodo) =>
  periodo
    ? `Con expediente: alumnos con Expediente Integral del ciclo ${ciclo} entregado ${textoPeriodo(periodo)}.`
    : `Con expediente: alumnos con Expediente Integral activo en el ciclo ${ciclo}.`;

const notaSinPlantel = (k) =>
  `${k.toLocaleString('es-MX')} alumnos activos tienen un CCT que no está en el catálogo de escuelas: se cuentan en el renglón "${SIN_PLANTEL}".`;

// "% del padrón" de cada renglón: fracciones que suman exactamente 100.0% (mayor residuo).
const porcentajesDelPadron = (alumnos, total) => repartirFracciones(alumnos, total);

async function padron(ciclo, periodo = null) {
  const exp = conExpediente(ciclo, periodo);
  const [filas] = await pool.query(
    `SELECT e.cct, e.nombre, e.localidad, e.ruta, e.nivel, e.turno,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.curp_hash IS NOT NULL), 0) AS curp_completa,
            COALESCE(SUM(${exp.sql}), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      GROUP BY e.cct
      ORDER BY e.localidad, e.nombre`,
    exp.params
  );
  const corte = await padronAlCorte(exp);
  const sp = corte.sinPlantel;
  const datos = filas.map((f) => [f.cct, f.nombre, f.localidad, f.ruta || '', f.nivel, f.turno, n(f.alumnos), n(f.curp_completa), n(f.con_expediente)]);
  const planteles = datos.length;
  const conAlumnos = datos.filter((f) => f[6] > 0).length;
  if (sp.alumnos) datos.push(['', SIN_PLANTEL, '', '', '', '', sp.alumnos, sp.curp, sp.conExpediente]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const alumnos = suma(6);
  const notas = [
    notaExpediente(ciclo, periodo),
    'Con CURP: alumnos con CURP capturada (se guarda cifrada; no implica validación ante RENAPO).',
  ];
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  if (notaCiclo(ciclo)) notas.push(notaCiclo(ciclo));
  return {
    filas: datos,
    totales: ['TOTAL', `${planteles} planteles`, '', '', '', '', alumnos, suma(7), suma(8)],
    base: { alumnos: corte.activos, columna: 'Alumnos' },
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
  const corte = await padronAlCorte();
  const total = corte.activos;
  const pct = porcentajesDelPadron(filas.map((f) => n(f.alumnos)), total);
  const datos = filas.map((f, i) => [
    f.grado ? `${f.grado}°` : 'Sin grado',
    n(f.planteles), n(f.grupos), n(f.mujeres), n(f.hombres), n(f.alumnos), pct[i],
  ]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  return {
    filas: datos,
    totales: ['TOTAL', '', suma(2), suma(3), suma(4), total, total ? 1 : 0],
    base: { alumnos: total, columna: 'Alumnos' },
    notas: [
      'Planteles y grupos se cuentan por grado: un plantel con varios grados aparece en cada uno.',
      'Grupos: combinaciones distintas de CCT y grupo capturadas en el padrón.',
    ],
    indicador: { etiqueta: 'Grupos activos', valor: `${suma(2).toLocaleString('es-MX')} grupos`, detalle: `${datos.length} grados con alumnos` },
  };
}

const COLS_NUT = (primeras) => [
  ...primeras,
  { titulo: 'Alumnos', tipo: 'numero' },
  { titulo: 'Evaluados', tipo: 'numero' },
  { titulo: 'Bajo peso', tipo: 'numero' },
  { titulo: '% bajo peso', tipo: 'porcentaje' },
  { titulo: 'Sobrepeso', tipo: 'numero' },
  { titulo: '% sobrepeso', tipo: 'porcentaje' },
];
const cifrasNut = (g) => [g.alumnos, g.evaluados, g.bajo, fraccion(g.bajo, g.evaluados), g.sobrepeso, fraccion(g.sobrepeso, g.evaluados)];

// Desglose de bajo peso y sobrepeso por plantel y por ruta (secciones de REP-NUT). Los
// porcentajes de cada renglón usan como base a sus alumnos evaluados (con peso y talla).
async function desgloseNutricional(totalAlumnos, bajo, sobrepeso) {
  const [planteles] = await pool.query(
    `SELECT e.cct, e.nombre, COALESCE(NULLIF(e.ruta, ''), 'Sin ruta') AS ruta,
            COUNT(*) AS alumnos,
            COALESCE(SUM(${CON_SOMATOMETRIA}), 0) AS evaluados,
            COALESCE(SUM(${CON_SOMATOMETRIA} AND ${IMC} < 15), 0) AS bajo,
            COALESCE(SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 20), 0) AS sobrepeso
       FROM beneficiarios b
       LEFT JOIN escuelas e ON e.cct = b.escuela_cct
      WHERE b.activo = 1
      GROUP BY e.cct, e.nombre, ruta
      ORDER BY e.cct IS NULL, ruta, e.nombre`
  );
  const grupos = planteles.map((f) => ({
    cct: f.cct, nombre: f.cct ? f.nombre : SIN_PLANTEL, ruta: f.cct ? f.ruta : SIN_PLANTEL,
    alumnos: n(f.alumnos), evaluados: n(f.evaluados), bajo: n(f.bajo), sobrepeso: n(f.sobrepeso),
  }));
  const rutas = new Map();
  for (const g of grupos) {
    const r = rutas.get(g.ruta) || { ruta: g.ruta, planteles: 0, alumnos: 0, evaluados: 0, bajo: 0, sobrepeso: 0 };
    if (g.cct) r.planteles += 1;
    for (const k of ['alumnos', 'evaluados', 'bajo', 'sobrepeso']) r[k] += g[k];
    rutas.set(g.ruta, r);
  }
  const suma = (lista, k) => lista.reduce((s, g) => s + g[k], 0);
  const tot = { alumnos: suma(grupos, 'alumnos'), evaluados: suma(grupos, 'evaluados'), bajo: suma(grupos, 'bajo'), sobrepeso: suma(grupos, 'sobrepeso') };
  // Controles: cada desglose suma el padrón y los mismos bajo peso / sobrepeso del informe.
  const controles = [
    { columna: 'Alumnos', valor: totalAlumnos },
    { columna: 'Bajo peso', valor: bajo },
    { columna: 'Sobrepeso', valor: sobrepeso },
  ];
  const conPlantel = grupos.filter((g) => g.cct).length;
  const listaRutas = [...rutas.values()];
  return [
    {
      titulo: 'Bajo peso y sobrepeso por plantel',
      hoja: 'Por plantel',
      columnas: COLS_NUT([{ titulo: 'CCT', tipo: 'texto' }, { titulo: 'Escuela', tipo: 'texto' }, { titulo: 'Ruta', tipo: 'texto' }]),
      filas: grupos.map((g) => [g.cct || '', g.nombre, g.ruta, ...cifrasNut(g)]),
      totales: ['TOTAL', `${conPlantel} planteles`, '', ...cifrasNut(tot)],
      controles,
    },
    {
      titulo: 'Bajo peso y sobrepeso por ruta',
      hoja: 'Por ruta',
      columnas: COLS_NUT([{ titulo: 'Ruta', tipo: 'texto' }, { titulo: 'Planteles', tipo: 'numero' }]),
      filas: listaRutas.map((r) => [r.ruta, r.planteles, ...cifrasNut(r)]),
      totales: [`TOTAL (${listaRutas.length} rutas)`, conPlantel, ...cifrasNut(tot)],
      controles,
    },
  ];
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
  // Base declarada: el TOTAL son los alumnos INSCRITOS activos al corte (el padrón). Los
  // cuatro renglones (incluido "Sin medición") lo suman. "% del padrón" usa esa base;
  // "% de evaluados" usa solo a los alumnos con peso y talla.
  const corte = await padronAlCorte();
  const total = corte.activos;
  const evaluados = n(r.evaluados);
  const cantidades = [n(r.bajo), n(r.normal), n(r.sobrepeso), total - evaluados];
  const delPadron = repartirFracciones(cantidades, total);
  const deEvaluados = repartirFracciones(cantidades.slice(0, 3), evaluados);
  const clases = [
    ['Bajo peso', 'IMC < 15.0'],
    ['Peso normal', 'IMC 15.0 – 19.9'],
    ['Sobrepeso', 'IMC de 20.0 o más'],
    ['Sin medición', 'Sin peso o talla'],
  ];
  return {
    filas: clases.map(([clasificacion, rango], i) => [clasificacion, rango, cantidades[i], i < 3 ? deEvaluados[i] : 'No aplica', delPadron[i]]),
    totales: ['TOTAL', 'Inscritos activos al corte', total, evaluados ? 1 : 0, total ? 1 : 0],
    base: { alumnos: total, columna: 'Alumnos' },
    secciones: await desgloseNutricional(total, cantidades[0], cantidades[2]),
    notas: [
      'Desgloses por plantel y por ruta: "% bajo peso" y "% sobrepeso" usan como base a los alumnos evaluados de cada renglón.',
      `Base del reporte: ${total.toLocaleString('es-MX')} alumnos inscritos activos al corte (100% de "% del padrón"). "% de evaluados" usa como base a los ${evaluados.toLocaleString('es-MX')} alumnos con peso y talla.`,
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
  const corte = await padronAlCorte();
  const sp = corte.sinPlantel;
  const total = corte.activos;
  const localidadesCatalogo = filas.length;
  const renglones = filas.map((f) => [f.localidad, n(f.planteles), n(f.preescolar), n(f.primaria), n(f.secundaria), n(f.alumnos)]);
  if (sp.alumnos) renglones.push([SIN_PLANTEL, 0, 0, 0, 0, sp.alumnos]);
  const pct = porcentajesDelPadron(renglones.map((f) => f[5]), total);
  const datos = renglones.map((f, i) => [...f, pct[i]]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const notas = ['Localidad y nivel según el catálogo de escuelas cargado del padrón DIFEM.'];
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  return {
    filas: datos,
    totales: [`TOTAL (${localidadesCatalogo} localidades)`, suma(1), suma(2), suma(3), suma(4), suma(5), total ? 1 : 0],
    base: { alumnos: total, columna: 'Alumnos' },
    notas,
    indicador: { etiqueta: 'Localidades atendidas', valor: `${localidadesCatalogo} localidades`, detalle: `${suma(1)} planteles en el municipio` },
  };
}

// Concentrado por turno: los turnos son los registrados en el catálogo de escuelas
// (Matutino, Vespertino, Tiempo Completo…); un plantel sin turno cuenta como "Sin turno".
async function turnos(ciclo, periodo = null) {
  const exp = conExpediente(ciclo, periodo);
  const [filas] = await pool.query(
    // Alias distinto de la columna (turno_escolar): en ORDER BY, "turno" se resolvería
    // como e.turno y chocaría con ONLY_FULL_GROUP_BY.
    `SELECT COALESCE(NULLIF(TRIM(e.turno), ''), 'Sin turno') AS turno_escolar,
            COUNT(DISTINCT e.cct) AS planteles,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.genero = 'Femenino'), 0) AS mujeres,
            COALESCE(SUM(b.genero = 'Masculino'), 0) AS hombres,
            COALESCE(SUM(b.id IS NOT NULL AND ${exp.sql}), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      GROUP BY 1
      ORDER BY turno_escolar = 'Sin turno', alumnos DESC, turno_escolar`,
    exp.params
  );
  const corte = await padronAlCorte(exp);
  const sp = corte.sinPlantel;
  const total = corte.activos;
  const turnosCatalogo = filas.length;
  const renglones = filas.map((f) => [f.turno_escolar, n(f.planteles), n(f.alumnos), n(f.mujeres), n(f.hombres), n(f.con_expediente)]);
  if (sp.alumnos) renglones.push([SIN_PLANTEL, 0, sp.alumnos, sp.mujeres, sp.hombres, sp.conExpediente]);
  const pct = porcentajesDelPadron(renglones.map((f) => f[2]), total);
  // "% con expediente" de cada turno: con expediente / alumnos de ese turno.
  const datos = renglones.map((f, i) => [...f, fraccion(f[5], f[2]), pct[i]]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const totalConExpediente = suma(5);
  const notas = [
    'Turno según el catálogo de escuelas cargado del padrón DIFEM (o capturado en el alta del plantel).',
    notaExpediente(ciclo, periodo),
  ];
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  if (notaCiclo(ciclo)) notas.push(notaCiclo(ciclo));
  const principal = datos[0];
  return {
    filas: datos,
    totales: [`TOTAL (${turnosCatalogo} turnos)`, suma(1), suma(2), suma(3), suma(4), totalConExpediente, fraccion(totalConExpediente, total), total ? 1 : 0],
    base: { alumnos: total, columna: 'Alumnos' },
    notas,
    indicador: {
      etiqueta: 'Turnos atendidos',
      valor: `${turnosCatalogo} turno${turnosCatalogo === 1 ? '' : 's'}`,
      detalle: principal ? `${principal[0]}: ${(principal[7] * 100).toFixed(1)}% de la matrícula` : 'Sin planteles',
    },
  };
}

// Concentrado por ruta de distribución (escuelas.ruta, capturada en Escuelas); un
// plantel sin ruta asignada cuenta como "Sin ruta".
async function rutas(ciclo, periodo = null) {
  const exp = conExpediente(ciclo, periodo);
  const [filas] = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(e.ruta), ''), 'Sin ruta') AS ruta_distribucion,
            COUNT(DISTINCT e.cct) AS planteles,
            COUNT(DISTINCT e.localidad) AS localidades,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.id IS NOT NULL AND ${exp.sql}), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1
      GROUP BY 1
      ORDER BY ruta_distribucion = 'Sin ruta', ruta_distribucion`,
    exp.params
  );
  const corte = await padronAlCorte(exp);
  const sp = corte.sinPlantel;
  const total = corte.activos;
  const renglones = filas.map((f) => [f.ruta_distribucion, n(f.planteles), n(f.localidades), n(f.alumnos), n(f.con_expediente)]);
  if (sp.alumnos) renglones.push([SIN_PLANTEL, 0, 0, sp.alumnos, sp.conExpediente]);
  const pct = porcentajesDelPadron(renglones.map((f) => f[3]), total);
  // "% con expediente" de cada ruta: con expediente / alumnos de esa ruta.
  const datos = renglones.map((f, i) => [...f, fraccion(f[4], f[3]), pct[i]]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const conExp = suma(4);
  const sinRuta = datos.find((f) => f[0] === 'Sin ruta');
  const notas = [
    'Ruta de distribución capturada en el catálogo de Escuelas (no viene en el padrón DIFEM).',
    notaExpediente(ciclo, periodo),
  ];
  if (sinRuta) notas.push(`${sinRuta[1]} plantel(es) aún no tienen ruta asignada.`);
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  if (notaCiclo(ciclo)) notas.push(notaCiclo(ciclo));
  const conRuta = datos.filter((f) => f[0] !== 'Sin ruta' && f[0] !== SIN_PLANTEL).length;
  return {
    filas: datos,
    totales: [`TOTAL (${conRuta} rutas)`, suma(1), '', suma(3), conExp, fraccion(conExp, total), total ? 1 : 0],
    base: { alumnos: total, columna: 'Alumnos' },
    notas,
    indicador: {
      etiqueta: 'Rutas de distribución',
      valor: `${conRuta} ruta${conRuta === 1 ? '' : 's'}`,
      detalle: sinRuta ? `${sinRuta[1]} planteles sin ruta` : 'Todos los planteles con ruta',
    },
  };
}

// Actividad del periodo por plantel: altas, expedientes recibidos, evidencias del
// plantel y bajas. Sin periodo explícito se usa el ciclo completo (agosto–julio).
// Nivel de avance de expedientes (sobre el porcentaje ya redondeado a un decimal, el mismo
// que se imprime): Alto ≥ 80%, Medio 50–79.9%, Bajo < 50%. Sin alumnos activos: sin nivel.
export function nivelAvance(fraccionAvance, activos) {
  if (!activos) return '';
  const r = Math.round(fraccionAvance * 1000) / 1000;
  return r >= 0.8 ? 'Alto' : r >= 0.5 ? 'Medio' : 'Bajo';
}

async function actividad(ciclo, periodo = null) {
  const rango = periodo || rangoDeCiclo(ciclo);
  const p = [rango.inicio, rango.fin];
  // Avance: alumnos activos del plantel con Expediente Integral activo del ciclo.
  const exp = conExpediente(ciclo, null);
  const [filas] = await pool.query(
    `SELECT e.cct, e.nombre, e.localidad, e.ruta, e.turno,
            (SELECT COUNT(*) FROM beneficiarios b WHERE b.escuela_cct = e.cct AND b.activo = 1) AS activos,
            (SELECT COUNT(*) FROM beneficiarios b WHERE b.escuela_cct = e.cct AND b.activo = 1 AND ${exp.sql}) AS con_expediente,
            (SELECT COUNT(*) FROM beneficiarios b
              WHERE b.escuela_cct = e.cct AND ${EN_PERIODO('b.creado_en')}) AS altas,
            (SELECT COUNT(*) FROM documentos d JOIN beneficiarios b ON b.id = d.beneficiario_id
              WHERE COALESCE(d.escuela_cct, b.escuela_cct) = e.cct AND d.categoria = '${DOCUMENTOS_PADRON[0].clave}'
                AND d.activo = 1 AND ${EN_PERIODO('d.creado_en')}) AS expedientes,
            (SELECT COUNT(*) FROM documentos d
              WHERE d.escuela_cct = e.cct AND d.beneficiario_id IS NULL AND d.activo = 1
                AND ${EN_PERIODO('d.creado_en')}) AS evidencias,
            (SELECT COUNT(*) FROM auditoria a JOIN beneficiarios b ON b.id = a.registro_id
              WHERE a.tabla_afectada = 'beneficiarios' AND a.accion = 'BAJA' AND b.escuela_cct = e.cct
                AND ${EN_PERIODO('a.fecha')}) AS bajas
       FROM escuelas e
     HAVING altas + expedientes + evidencias + bajas > 0
      ORDER BY e.localidad, e.nombre`,
    [...exp.params, ...p, ...p, ...p, ...p]
  );
  const datos = filas.map((f) => {
    const activos = n(f.activos);
    const avance = fraccion(n(f.con_expediente), activos);
    return [f.cct, f.nombre, f.localidad, f.ruta || '', f.turno, n(f.altas), n(f.expedientes), n(f.evidencias), n(f.bajas),
      activos, activos ? avance : '', nivelAvance(avance, activos)];
  });
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const conExpTotal = filas.reduce((s, f) => s + n(f.con_expediente), 0);
  const avanceTotal = fraccion(conExpTotal, suma(9));
  return {
    filas: datos,
    totales: ['TOTAL', `${datos.length} planteles con actividad`, '', '', '', suma(5), suma(6), suma(7), suma(8), suma(9), avanceTotal, nivelAvance(avanceTotal, suma(9))],
    notas: [
      `% avance de expedientes: alumnos activos del plantel con Expediente Integral activo del ciclo ${ciclo} / alumnos activos del plantel. Avance: Alto (80% o más), Medio (50% a 79.9%), Bajo (menos de 50%).`,
      `Periodo ${textoPeriodo(rango)}${periodo ? '' : ` (ciclo escolar ${ciclo} completo)`}.`,
      'Altas: alumnos dados de alta en el sistema en el periodo (padrón, registro manual o por PDF), según su plantel actual.',
      'Expedientes: Expedientes Integrales vigentes recibidos en el periodo; evidencias: documentos del plantel (recepción, actas CEAP, fotografías).',
      'Bajas: bajas lógicas registradas en la bitácora de auditoría dentro del periodo.',
    ],
    indicador: {
      etiqueta: 'Expedientes recibidos',
      valor: `${suma(6).toLocaleString('es-MX')} expedientes`,
      detalle: `${datos.length} planteles con actividad ${textoPeriodo(rango)}`,
    },
  };
}

export const REPORTES = [
  {
    tipo: 'padron',
    ref: 'REP-PAD-01',
    prefijo: 'REP-PAD',
    icono: 'insert_chart',
    titulo: 'Padrón de Beneficiarios por Plantel Educativo',
    descripcion: 'Alumnos activos por CCT con localidad, ruta, nivel y turno, CURP capturada y avance del expediente digital del ciclo (y periodo) elegido.',
    horizontal: true,
    porCiclo: true,
    porPeriodo: true,
    columnas: [
      { titulo: 'CCT', tipo: 'texto', ancho: 12 },
      { titulo: 'Escuela', tipo: 'texto', ancho: 30 },
      { titulo: 'Localidad', tipo: 'texto', ancho: 22 },
      { titulo: 'Ruta', tipo: 'texto', ancho: 9 },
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
  {
    tipo: 'turnos',
    ref: 'REP-TUR-05',
    prefijo: 'REP-TUR',
    icono: 'schedule',
    titulo: 'Concentrado de Matrícula por Turno',
    descripcion: 'Planteles y alumnos activos por turno escolar, con desglose por sexo y avance del expediente digital del ciclo (y periodo) elegido.',
    porCiclo: true,
    porPeriodo: true,
    columnas: [
      { titulo: 'Turno', tipo: 'texto', ancho: 16 },
      { titulo: 'Planteles', tipo: 'numero', ancho: 10 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: 'Mujeres', tipo: 'numero', ancho: 10 },
      { titulo: 'Hombres', tipo: 'numero', ancho: 10 },
      { titulo: 'Con expediente', tipo: 'numero', ancho: 11 },
      { titulo: '% con expediente', tipo: 'porcentaje', ancho: 12 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 12 },
    ],
    consultar: turnos,
  },
  {
    tipo: 'rutas',
    ref: 'REP-RUT-06',
    prefijo: 'REP-RUT',
    icono: 'route',
    titulo: 'Concentrado de Cobertura por Ruta de Distribución',
    descripcion: 'Planteles, localidades y alumnos activos por ruta de distribución, con avance del expediente digital del ciclo (y periodo) elegido.',
    porCiclo: true,
    porPeriodo: true,
    columnas: [
      { titulo: 'Ruta', tipo: 'texto', ancho: 18 },
      { titulo: 'Planteles', tipo: 'numero', ancho: 10 },
      { titulo: 'Localidades', tipo: 'numero', ancho: 11 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: 'Con expediente', tipo: 'numero', ancho: 11 },
      { titulo: '% con expediente', tipo: 'porcentaje', ancho: 12 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 12 },
    ],
    consultar: rutas,
  },
  {
    tipo: 'actividad',
    ref: 'REP-ACT-07',
    prefijo: 'REP-ACT',
    icono: 'event_note',
    titulo: 'Actividad del Periodo por Plantel',
    descripcion: 'Altas, expedientes recibidos, evidencias del plantel y bajas registradas en el periodo elegido (por omisión, el ciclo escolar completo).',
    horizontal: true,
    porCiclo: true,
    porPeriodo: true,
    columnas: [
      { titulo: 'CCT', tipo: 'texto', ancho: 12 },
      { titulo: 'Escuela', tipo: 'texto', ancho: 28 },
      { titulo: 'Localidad', tipo: 'texto', ancho: 20 },
      { titulo: 'Ruta', tipo: 'texto', ancho: 9 },
      { titulo: 'Turno', tipo: 'texto', ancho: 11 },
      { titulo: 'Altas', tipo: 'numero', ancho: 8 },
      { titulo: 'Expedientes', tipo: 'numero', ancho: 10 },
      { titulo: 'Evidencias', tipo: 'numero', ancho: 10 },
      { titulo: 'Bajas', tipo: 'numero', ancho: 8 },
      { titulo: 'Alumnos activos', tipo: 'numero', ancho: 9 },
      { titulo: '% avance de expedientes', tipo: 'porcentaje', ancho: 11 },
      { titulo: 'Avance', tipo: 'texto', ancho: 9 },
    ],
    consultar: actividad,
  },
];

export function buscarReporte(tipo) {
  return REPORTES.find((r) => r.tipo === tipo) || null;
}
