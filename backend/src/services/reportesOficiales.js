import pool from '../db/database.js';
import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe, rangoDeCiclo } from '../utils/cicloEscolar.js';
import { repartirFracciones } from './cuadreReporte.js';
import { contar } from './pdf/formato.js';
import { SIN_FILTRO, condicion } from './alcanceReporte.js';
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
// Cifras clave (`resumen`): lo que se lee primero en el PDF y el Excel.
const cifra = (v) => v.toLocaleString('es-MX');
// `principal`: el resultado del reporte en una frase, calculada con los mismos datos de la tabla.
// Renglón con más alumnos; null si hay empate o no hay alumnos (no se afirma nada).
function mayor(filas, i) {
  const [a, b] = [...filas].sort((x, y) => y[i] - x[i]);
  return a && a[i] > 0 && (!b || a[i] > b[i]) ? a : null;
}
const cifraConPct = (parte, total) => (total ? `${cifra(parte)} (${(fraccion(parte, total) * 100).toFixed(1)}%)` : cifra(parte));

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

async function padron(ciclo, periodo = null, filtro = SIN_FILTRO) {
  const exp = conExpediente(ciclo, periodo);
  const [filas] = await pool.query(
    `SELECT e.cct, e.nombre, e.localidad, e.ruta, e.nivel, e.turno,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.curp_hash IS NOT NULL), 0) AS curp_completa,
            COALESCE(SUM(${exp.sql}), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1${condicion(filtro, 'WHERE')}
      GROUP BY e.cct
      ORDER BY e.localidad, e.nombre`,
    [...exp.params, ...filtro.params]
  );
  const corte = await padronAlCorte(exp, pool, filtro);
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
    totales: ['TOTAL', contar(planteles, 'planteles'), '', '', '', '', alumnos, suma(7), suma(8)],
    principal: alumnos === 0 ? null : suma(8) === alumnos
      ? 'Todos los alumnos tienen su expediente entregado.'
      : `Hay expedientes entregados en ${cifra(datos.filter((f) => f[0] && f[8] > 0).length)} de ${contar(planteles, 'planteles')}; faltan los de ${cifraConPct(alumnos - suma(8), alumnos).replace(' (', ' alumnos (')}.`,
    resumen: [['Planteles', cifra(planteles)], ['Alumnos', cifra(alumnos)], ['Con CURP', cifraConPct(suma(7), alumnos)], ['Con expediente', cifraConPct(suma(8), alumnos)]],
    base: { alumnos: corte.activos, columna: 'Alumnos' },
    notas,
    indicador: { etiqueta: 'Matrícula registrada', valor: `${alumnos.toLocaleString('es-MX')} alumnos`, detalle: `${conAlumnos} de ${planteles} planteles con alumnos` },
  };
}

// Matrícula por nivel y grado: "3°" existe en preescolar, primaria y secundaria, así que cada
// renglón es un grado DE un nivel (nivel según el plantel del alumno).
const NIVELES = ['Preescolar', 'Primaria', 'Secundaria'];
const NIVEL = "COALESCE(NULLIF(TRIM(e.nivel), ''), 'Sin nivel')";
const ordenNivel = (nivel) => (nivel === 'Sin nivel' ? 99 : NIVELES.includes(nivel) ? NIVELES.indexOf(nivel) : 50);

async function grados(ciclo, periodo = null, filtro = SIN_FILTRO) {
  const [filas] = await pool.query(
    `SELECT ${NIVEL} AS nivel_escolar, b.grado, COUNT(*) AS alumnos,
            COUNT(DISTINCT b.escuela_cct) AS planteles,
            COUNT(DISTINCT b.escuela_cct, b.grupo) AS grupos,
            COALESCE(SUM(b.genero = 'Femenino'), 0) AS mujeres,
            COALESCE(SUM(b.genero = 'Masculino'), 0) AS hombres
       FROM beneficiarios b
       LEFT JOIN escuelas e ON e.cct = b.escuela_cct
      WHERE b.activo = 1${condicion(filtro, 'AND')}
      GROUP BY nivel_escolar, b.grado`,
    filtro.params
  );
  // Planteles distintos por nivel: no es la suma de los grados (un plantel tiene varios).
  const [porNivel] = await pool.query(
    `SELECT ${NIVEL} AS nivel_escolar, COUNT(DISTINCT b.escuela_cct) AS planteles_nivel
       FROM beneficiarios b
       LEFT JOIN escuelas e ON e.cct = b.escuela_cct
      WHERE b.activo = 1${condicion(filtro, 'AND')}
      GROUP BY nivel_escolar`,
    filtro.params
  );
  const comparar = (a, b) =>
    ordenNivel(a.nivel_escolar) - ordenNivel(b.nivel_escolar) || a.nivel_escolar.localeCompare(b.nivel_escolar, 'es') ||
    (Number(a.grado) || 99) - (Number(b.grado) || 99);
  filas.sort(comparar);
  const corte = await padronAlCorte(null, pool, filtro);
  const total = corte.activos;
  const pct = porcentajesDelPadron(filas.map((f) => n(f.alumnos)), total);
  const datos = filas.map((f, i) => [
    f.nivel_escolar, f.grado ? `${f.grado}°` : 'Sin grado',
    n(f.planteles), n(f.grupos), n(f.mujeres), n(f.hombres), n(f.alumnos), pct[i],
  ]);
  const sumar = (lista, i) => lista.reduce((s, f) => s + f[i], 0);
  const suma = (i) => sumar(datos, i);
  const niveles = [...new Set(datos.map((f) => f[0]))].map((nivel) => {
    const g = datos.filter((f) => f[0] === nivel);
    // El % suma los de sus grados (en décimas), para que ambas tablas coincidan.
    return [nivel, n(porNivel.find((f) => f.nivel_escolar === nivel)?.planteles_nivel), sumar(g, 3), sumar(g, 4), sumar(g, 5), sumar(g, 6), Math.round(sumar(g, 7) * 1000) / 1000];
  });
  const masAlumnos = mayor(niveles.filter((f) => f[0] !== 'Sin nivel'), 5);
  const masGrado = mayor(datos.filter((f) => f[1] !== 'Sin grado'), 6);
  // Preescolar y secundaria solo tienen 3 grados: lo demás es un error de captura.
  const fueraDeNivel = sumar(filas.filter((f) => ['Preescolar', 'Secundaria'].includes(f.nivel_escolar) && Number(f.grado) > 3).map((f) => [n(f.alumnos)]), 0);
  const notas = [
    'Nivel según el plantel del alumno. Un plantel con varios grados se cuenta en cada uno; en la tabla por nivel se cuenta una sola vez.',
    'Grupos: combinaciones distintas de CCT, grado y grupo capturadas en el padrón.',
  ];
  if (fueraDeNivel) notas.push(`Por revisar: ${contar(fueraDeNivel, 'alumnos')} de preescolar o secundaria con un grado mayor a 3°.`);
  return {
    filas: datos,
    totales: ['TOTAL', '', '', suma(3), suma(4), suma(5), total, total ? 1 : 0],
    principal: niveles.length === 1 && filtro.sql
      ? masGrado && `El grado con más alumnos es ${masGrado[1]}: ${cifra(masGrado[6])} (${(masGrado[7] * 100).toFixed(1)}%).`
      : masAlumnos && `${masAlumnos[0]} concentra la mayor matrícula: ${contar(masAlumnos[5], 'alumnos')} (${(masAlumnos[6] * 100).toFixed(1)}%).`,
    resumen: [['Alumnos', cifra(total)], ['Grupos', cifra(suma(3))], ['Mujeres', cifraConPct(suma(4), total)], ['Hombres', cifraConPct(suma(5), total)]],
    base: { alumnos: total, columna: 'Alumnos' },
    secciones: [{
      titulo: 'Subtotales por nivel',
      hoja: 'Por nivel',
      columnas: [
        { titulo: 'Nivel', tipo: 'texto' }, { titulo: 'Planteles', tipo: 'numero' }, { titulo: 'Grupos', tipo: 'numero' }, { titulo: 'Mujeres', tipo: 'numero' },
        { titulo: 'Hombres', tipo: 'numero' }, { titulo: 'Alumnos', tipo: 'numero' }, { titulo: '% del padrón', tipo: 'porcentaje' },
      ],
      filas: niveles,
      totales: ['TOTAL', sumar(niveles, 1), suma(3), suma(4), suma(5), total, total ? 1 : 0],
      controles: [{ columna: 'Alumnos', valor: total }],
    }],
    notas,
    indicador: { etiqueta: 'Grupos activos', valor: `${suma(3).toLocaleString('es-MX')} grupos`, detalle: `${datos.length} grados en ${niveles.length} niveles` },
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
// Sin alumnos evaluados no hay porcentaje: "0.0%" haría creer que no hay casos.
const tasaNut = (parte, evaluados) => (evaluados ? fraccion(parte, evaluados) : 'Sin medición');
const cifrasNut = (g) => [g.alumnos, g.evaluados, g.bajo, tasaNut(g.bajo, g.evaluados), g.sobrepeso, tasaNut(g.sobrepeso, g.evaluados)];

// Desglose de bajo peso y sobrepeso por plantel y por ruta (secciones de REP-NUT). Los
// porcentajes de cada renglón usan como base a sus alumnos evaluados (con peso y talla).
async function desgloseNutricional(totalAlumnos, bajo, sobrepeso, filtro) {
  const [planteles] = await pool.query(
    `SELECT e.cct, e.nombre, COALESCE(NULLIF(e.ruta, ''), 'Sin ruta') AS ruta,
            COUNT(*) AS alumnos,
            COALESCE(SUM(${CON_SOMATOMETRIA}), 0) AS evaluados,
            COALESCE(SUM(${CON_SOMATOMETRIA} AND ${IMC} < 15), 0) AS bajo,
            COALESCE(SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 20), 0) AS sobrepeso
       FROM beneficiarios b
       LEFT JOIN escuelas e ON e.cct = b.escuela_cct
      WHERE b.activo = 1${condicion(filtro, 'AND')}
      GROUP BY e.cct, e.nombre, ruta
      ORDER BY e.cct IS NULL, ruta, e.nombre`,
    filtro.params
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
  const conRuta = listaRutas.filter((r) => r.ruta !== 'Sin ruta' && r.ruta !== SIN_PLANTEL).length;
  // Los planteles sin ninguna medición se agrupan en un renglón; así el detalle sigue sumando el padrón.
  const sinMedir = grupos.filter((g) => g.cct && !g.evaluados);
  const filasPlantel = grupos.filter((g) => g.cct && g.evaluados).map((g) => [g.cct, g.nombre, g.ruta, ...cifrasNut(g)]);
  if (sinMedir.length) {
    const resto = { alumnos: suma(sinMedir, 'alumnos'), evaluados: 0, bajo: 0, sobrepeso: 0 };
    filasPlantel.push(['Otros', `${contar(sinMedir.length, 'planteles')} sin mediciones`, sinMedir.every((g) => g.ruta === 'Sin ruta') ? 'Sin ruta' : 'Varias', ...cifrasNut(resto)]);
  }
  for (const g of grupos.filter((x) => !x.cct)) filasPlantel.push(['', g.nombre, g.ruta, ...cifrasNut(g)]);
  const secciones = [
    {
      titulo: 'Bajo peso y sobrepeso por plantel',
      hoja: 'Por plantel',
      columnas: COLS_NUT([{ titulo: 'CCT', tipo: 'texto' }, { titulo: 'Escuela', tipo: 'texto' }, { titulo: 'Ruta', tipo: 'texto' }]),
      filas: filasPlantel,
      totales: ['TOTAL', contar(conPlantel, 'planteles'), '', ...cifrasNut(tot)],
      controles,
    },
    // Sin rutas asignadas este desglose solo repetiría el total.
    conRuta > 0 && {
      titulo: 'Bajo peso y sobrepeso por ruta',
      hoja: 'Por ruta',
      columnas: COLS_NUT([{ titulo: 'Ruta', tipo: 'texto' }, { titulo: 'Planteles', tipo: 'numero' }]),
      filas: listaRutas.map((r) => [r.ruta, r.planteles, ...cifrasNut(r)]),
      totales: [`TOTAL (${contar(conRuta, 'rutas')})`, conPlantel, ...cifrasNut(tot)],
      controles,
    },
  ].filter(Boolean);
  return { secciones, medidos: { con: conPlantel - sinMedir.length, total: conPlantel } };
}

async function somatometria(ciclo, periodo = null, filtro = SIN_FILTRO) {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS total,
            SUM(${CON_SOMATOMETRIA}) AS evaluados,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} < 15) AS bajo,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 15 AND ${IMC} < 20) AS normal,
            SUM(${CON_SOMATOMETRIA} AND ${IMC} >= 20) AS sobrepeso
       FROM beneficiarios b
      WHERE b.activo = 1${filtro.sql ? ` AND b.escuela_cct IN (SELECT e.cct FROM escuelas e WHERE ${filtro.sql})` : ''}`,
    filtro.params
  );
  // Base declarada: el TOTAL son los alumnos INSCRITOS activos al corte (el padrón). Los
  // cuatro renglones (incluido "Sin medición") lo suman. "% del padrón" usa esa base;
  // "% de evaluados" usa solo a los alumnos con peso y talla.
  const corte = await padronAlCorte(null, pool, filtro);
  const total = corte.activos;
  const evaluados = n(r.evaluados);
  const cantidades = [n(r.bajo), n(r.normal), n(r.sobrepeso), total - evaluados];
  const delPadron = repartirFracciones(cantidades, total);
  const deEvaluados = repartirFracciones(cantidades.slice(0, 3), evaluados);
  const { secciones, medidos } = await desgloseNutricional(total, cantidades[0], cantidades[2], filtro);
  const clases = [
    ['Bajo peso', 'IMC < 15.0'],
    ['Peso normal', 'IMC 15.0 – 19.9'],
    ['Sobrepeso', 'IMC de 20.0 o más'],
    ['Sin medición', 'Sin peso o talla'],
  ];
  return {
    filas: clases.map(([clasificacion, rango], i) => [clasificacion, rango, cantidades[i], i < 3 ? deEvaluados[i] : 'No aplica', delPadron[i]]),
    totales: ['TOTAL', 'Inscritos activos al corte', total, evaluados ? 1 : 0, total ? 1 : 0],
    resumen: [
      ['Alumnos', cifra(total)], ['Evaluados (con peso y talla)', cifraConPct(evaluados, total)],
      ['Bajo peso, de los evaluados', cifraConPct(cantidades[0], evaluados)], ['Sobrepeso, de los evaluados', cifraConPct(cantidades[2], evaluados)],
    ],
    principal: medidos ? `Hay mediciones en ${cifra(medidos.con)} de ${contar(medidos.total, 'planteles')}.` : null,
    aviso: evaluados < total
      ? `Solo ${cifra(evaluados)} de ${contar(total, 'alumnos')} ${evaluados === 1 ? 'tiene' : 'tienen'} peso y talla capturados. Los porcentajes de bajo peso y sobrepeso describen únicamente a los evaluados, no a todos los alumnos.`
      : null,
    base: { alumnos: total, columna: 'Alumnos' },
    secciones,
    notas: [
      'Desgloses: "% bajo peso" y "% sobrepeso" usan como base a los alumnos evaluados de cada renglón.',
      `Base del reporte: ${total.toLocaleString('es-MX')} alumnos inscritos activos al corte (100% de "% del padrón"). "% de evaluados" usa como base a los ${evaluados.toLocaleString('es-MX')} alumnos con peso y talla.`,
      'IMC = peso (kg) / talla (m)². Cortes del semáforo del sistema (los mismos de Búsqueda Avanzada).',
      'Es un tamizaje orientativo: no sustituye la valoración IMC-para-la-edad y sexo de la OMS por personal de salud.',
    ],
    indicador: { etiqueta: 'Alumnos con medición', valor: `${evaluados} de ${total.toLocaleString('es-MX')}`, detalle: `${(fraccion(evaluados, total) * 100).toFixed(2)}% del padrón` },
  };
}

async function localidades(ciclo, periodo = null, filtro = SIN_FILTRO) {
  const [filas] = await pool.query(
    `SELECT COALESCE(NULLIF(e.localidad, ''), 'Sin localidad') AS localidad,
            COUNT(DISTINCT e.cct) AS planteles,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Preescolar' THEN e.cct END) AS preescolar,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Primaria' THEN e.cct END) AS primaria,
            COUNT(DISTINCT CASE WHEN e.nivel = 'Secundaria' THEN e.cct END) AS secundaria,
            COUNT(b.id) AS alumnos
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1${condicion(filtro, 'WHERE')}
      GROUP BY 1
      ORDER BY alumnos DESC, localidad`,
    filtro.params
  );
  const corte = await padronAlCorte(null, pool, filtro);
  const sp = corte.sinPlantel;
  const total = corte.activos;
  const localidadesCatalogo = filas.length;
  const renglones = filas.map((f) => [f.localidad, n(f.planteles), n(f.preescolar), n(f.primaria), n(f.secundaria), n(f.alumnos)]);
  if (sp.alumnos) renglones.push([SIN_PLANTEL, 0, 0, 0, 0, sp.alumnos]);
  const pct = porcentajesDelPadron(renglones.map((f) => f[5]), total);
  const datos = renglones.map((f, i) => [...f, pct[i]]);
  const suma = (i) => datos.reduce((s, f) => s + f[i], 0);
  const masAlumnos = mayor(datos.filter((f) => f[0] !== 'Sin localidad' && f[0] !== SIN_PLANTEL), 5);
  const notas = ['Localidad y nivel según el catálogo de escuelas cargado del padrón DIFEM.'];
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  return {
    filas: datos,
    totales: [`TOTAL (${contar(localidadesCatalogo, 'localidades')})`, suma(1), suma(2), suma(3), suma(4), suma(5), total ? 1 : 0],
    principal: masAlumnos && `${masAlumnos[0]} es la localidad con más alumnos: ${cifra(masAlumnos[5])} (${(masAlumnos[6] * 100).toFixed(1)}%).`,
    resumen: [['Localidades', cifra(localidadesCatalogo)], ['Planteles', cifra(suma(1))], ['Alumnos', cifra(total)]],
    base: { alumnos: total, columna: 'Alumnos' },
    notas,
    indicador: { etiqueta: 'Localidades atendidas', valor: `${localidadesCatalogo} localidades`, detalle: `${suma(1)} planteles en el municipio` },
  };
}

// Concentrado por turno: los turnos son los registrados en el catálogo de escuelas
// (Matutino, Vespertino, Tiempo Completo…); un plantel sin turno cuenta como "Sin turno".
async function turnos(ciclo, periodo = null, filtro = SIN_FILTRO) {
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
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1${condicion(filtro, 'WHERE')}
      GROUP BY 1
      ORDER BY turno_escolar = 'Sin turno', alumnos DESC, turno_escolar`,
    [...exp.params, ...filtro.params]
  );
  const corte = await padronAlCorte(exp, pool, filtro);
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
  const masAlumnos = mayor(datos.filter((f) => f[0] !== 'Sin turno' && f[0] !== SIN_PLANTEL), 2);
  return {
    filas: datos,
    totales: [`TOTAL (${contar(turnosCatalogo, 'turnos')})`, suma(1), suma(2), suma(3), suma(4), totalConExpediente, fraccion(totalConExpediente, total), total ? 1 : 0],
    principal: masAlumnos && (masAlumnos[2] === total
      ? `Toda la matrícula está en el turno ${masAlumnos[0]}.`
      : `El turno ${masAlumnos[0]} concentra la mayor matrícula: ${contar(masAlumnos[2], 'alumnos')} (${(masAlumnos[7] * 100).toFixed(1)}%).`),
    resumen: [['Turnos', cifra(turnosCatalogo)], ['Planteles', cifra(suma(1))], ['Alumnos', cifra(total)], ['Con expediente', cifraConPct(totalConExpediente, total)]],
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
async function rutas(ciclo, periodo = null, filtro = SIN_FILTRO) {
  const exp = conExpediente(ciclo, periodo);
  const [filas] = await pool.query(
    `SELECT COALESCE(NULLIF(TRIM(e.ruta), ''), 'Sin ruta') AS ruta_distribucion,
            COUNT(DISTINCT e.cct) AS planteles,
            COUNT(DISTINCT e.localidad) AS localidades,
            COUNT(b.id) AS alumnos,
            COALESCE(SUM(b.id IS NOT NULL AND ${exp.sql}), 0) AS con_expediente
       FROM escuelas e
       LEFT JOIN beneficiarios b ON b.escuela_cct = e.cct AND b.activo = 1${condicion(filtro, 'WHERE')}
      GROUP BY 1
      ORDER BY ruta_distribucion = 'Sin ruta', ruta_distribucion`,
    [...exp.params, ...filtro.params]
  );
  const corte = await padronAlCorte(exp, pool, filtro);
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
  if (sinRuta) notas.push(`${contar(sinRuta[1], 'planteles')} sin ruta asignada todavía.`);
  if (sp.alumnos) notas.push(notaSinPlantel(sp.alumnos));
  if (notaCiclo(ciclo)) notas.push(notaCiclo(ciclo));
  const conRuta = datos.filter((f) => f[0] !== 'Sin ruta' && f[0] !== SIN_PLANTEL).length;
  const masAlumnos = mayor(datos.filter((f) => f[0] !== 'Sin ruta' && f[0] !== SIN_PLANTEL), 3);
  return {
    filas: datos,
    totales: [`TOTAL (${contar(conRuta, 'rutas')})`, suma(1), '', suma(3), conExp, fraccion(conExp, total), total ? 1 : 0],
    principal: conRuta === 0
      ? 'Ningún plantel tiene ruta de distribución asignada todavía.'
      : `${sinRuta ? `${contar(sinRuta[1], 'planteles')} sin ruta asignada` : 'Todos los planteles tienen ruta asignada'}${masAlumnos ? `; la ruta con más alumnos es ${masAlumnos[0]}, con ${cifra(masAlumnos[3])}` : ''}.`,
    resumen: [['Rutas', cifra(conRuta)], ['Planteles', cifra(suma(1))], ['Alumnos', cifra(total)], ['Con expediente', cifraConPct(conExp, total)]],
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

async function actividad(ciclo, periodo = null, filtro = SIN_FILTRO) {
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
       FROM escuelas e${condicion(filtro, 'WHERE')}
     HAVING altas + expedientes + evidencias + bajas > 0
      ORDER BY e.localidad, e.nombre`,
    [...exp.params, ...p, ...p, ...p, ...p, ...filtro.params]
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
    totales: ['TOTAL', `${contar(datos.length, 'planteles')} con actividad`, '', '', '', suma(5), suma(6), suma(7), suma(8), suma(9), avanceTotal, nivelAvance(avanceTotal, suma(9))],
    principal: datos.length
      ? `Avance de expedientes por plantel: ${['Alto', 'Medio', 'Bajo'].map((nivel) => `${cifra(datos.filter((f) => f[11] === nivel).length)} en ${nivel}`).join(', ')}. Sin ningún expediente del ciclo: ${contar(filas.filter((f) => n(f.activos) && !n(f.con_expediente)).length, 'planteles')}.`
      : null,
    resumen: [
      ['Planteles con actividad', cifra(datos.length)], ['Alumnos activos', cifra(suma(9))], ['Altas', cifra(suma(5))],
      ['Expedientes recibidos', cifra(suma(6))], ['Evidencias', cifra(suma(7))], ['Bajas', cifra(suma(8))],
    ],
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

// `filtros`: por cuáles datos del plantel se puede acotar cada reporte (services/alcanceReporte.js).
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
    filtros: ['nivel', 'localidad'],
    consultar: padron,
  },
  {
    tipo: 'grados',
    ref: 'REP-GRD-02',
    prefijo: 'REP-GRD',
    icono: 'school',
    titulo: 'Distribución de la Matrícula por Grado',
    descripcion: 'Alumnos activos por nivel y grado escolar con planteles, grupos y desglose por sexo.',
    columnas: [
      { titulo: 'Nivel', tipo: 'texto', ancho: 12 },
      { titulo: 'Grado', tipo: 'texto', ancho: 12 },
      { titulo: 'Planteles', tipo: 'numero', ancho: 11 },
      { titulo: 'Grupos', tipo: 'numero', ancho: 10 },
      { titulo: 'Mujeres', tipo: 'numero', ancho: 10 },
      { titulo: 'Hombres', tipo: 'numero', ancho: 10 },
      { titulo: 'Alumnos', tipo: 'numero', ancho: 10 },
      { titulo: '% del padrón', tipo: 'porcentaje', ancho: 12 },
    ],
    filtros: ['cct', 'nivel', 'localidad'],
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
    filtros: ['cct', 'nivel', 'localidad'],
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
    filtros: ['nivel'],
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
    filtros: ['nivel', 'localidad'],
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
    filtros: ['nivel'],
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
    filtros: ['cct', 'nivel', 'localidad'],
    consultar: actividad,
  },
];

export function buscarReporte(tipo) {
  return REPORTES.find((r) => r.tipo === tipo) || null;
}
