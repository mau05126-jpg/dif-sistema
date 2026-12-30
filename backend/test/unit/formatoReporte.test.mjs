// Formato del PDF (grupo 4): pie con padrón al corte y total del reporte, sin QR y
// gráfica de barras en REP-GRD / REP-NUT / REP-TUR. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFParse } from 'pdf-parse';
import { generarPdf } from '../../src/services/pdf/generarPdf.js';
import { totalDelReporte } from '../../src/services/pdf/componentes.js';

const GRD = {
  ref: 'REP-GRD-02',
  titulo: 'Distribución de la Matrícula por Grado',
  columnas: [
    { titulo: 'Grado', tipo: 'texto' }, { titulo: 'Alumnos', tipo: 'numero' }, { titulo: '% del padrón', tipo: 'porcentaje' },
  ],
};
const datos = {
  filas: [['1°', 60, 0.6], ['2°', 40, 0.4]],
  totales: ['TOTAL', 100, 1],
  base: { alumnos: 100, columna: 'Alumnos' },
  notas: [],
};
const meta = { folio: 'REP-GRD-2026-00009', ciclo: '2026-2027', fecha: new Date('2026-12-15T10:30:00-06:00'), autor: 'Ana Pérez', rol: 'admin', padronTotal: 100 };

async function paginas(pdf) {
  const p = new PDFParse({ data: pdf });
  const r = await p.getText();
  await p.destroy();
  return r.pages;
}

test('Pie: padrón total al corte y total de este reporte en cada página', async () => {
  const pags = await paginas(await generarPdf(GRD, datos, meta));
  for (const pg of pags) {
    assert.match(pg.text.replace(/\s+/g, ' '), /Padrón total al corte: 100 alumnos · Total de este reporte: 100 alumnos/);
  }
});

test('Total de este reporte: alumnos con base declarada; renglones y su unidad en listados', () => {
  assert.equal(totalDelReporte(datos), '100 alumnos');
  assert.equal(totalDelReporte({ filas: [[1], [2], [3]], totales: ['TOTAL', '3 planteles'] }), '3 planteles');
  assert.equal(totalDelReporte({ filas: [[1]], totales: ['TOTAL'] }), '1 registro');
});

test('Gráfica de barras: título, etiquetas y valores en REP-TUR; no en otros formatos', async () => {
  const TUR = { ...GRD, ref: 'REP-TUR-05', columnas: [{ titulo: 'Turno', tipo: 'texto' }, ...GRD.columnas.slice(1)] };
  const txt = (await paginas(await generarPdf(TUR, datos, meta))).map((p) => p.text).join('\n');
  assert.match(txt, /ALUMNOS POR TURNO/);
  assert.match(txt, /60 \(60\.0%\)/);
  const otro = { ...GRD, ref: 'REP-LOC-04', titulo: 'Otro' };
  const txt2 = (await paginas(await generarPdf(otro, datos, meta))).map((p) => p.text).join('\n');
  assert.doesNotMatch(txt2, /ALUMNOS POR/);
});

test('REP-GRD: una sola hoja, con total en la tabla y sin contador "Mostrando"', async () => {
  const pags = await paginas(await generarPdf(GRD, datos, meta));
  assert.equal(pags.length, 1);
  assert.match(pags[0].text, /TOTAL\s+100\s+100\.0%/);
  assert.doesNotMatch(pags[0].text, /Mostrando|RESUMEN/);
});

test('Ruta: la columna se omite (con nota) solo si ningún renglón tiene ruta', async () => {
  const { sinRutaVacia } = await import('../../src/services/pdf/formato.js');
  const rep = { ref: 'REP-X', columnas: ['CCT', 'Ruta', 'Alumnos'].map((titulo) => ({ titulo, tipo: 'texto' })) };
  const d = (r1, r2) => ({ filas: [['A', r1, 1], ['B', r2, 2]], totales: ['TOTAL', '', 3], notas: [] });
  const [r, sin] = sinRutaVacia(rep, d('', 'Sin ruta'));
  assert.deepEqual(r.columnas.map((c) => c.titulo), ['CCT', 'Alumnos']);
  assert.deepEqual([sin.filas, sin.totales], [[['A', 1], ['B', 2]], ['TOTAL', 3]]);
  assert.match(sin.notas[0], /Se omite la columna "Ruta"/);
  const con = d('R-01', '');
  assert.deepEqual(sinRutaVacia(rep, con), [rep, con]);
  // REP-RUT: la ruta es el concepto del renglón, nunca se quita.
  const rut = { ref: 'REP-RUT-06', columnas: [{ titulo: 'Ruta', tipo: 'texto' }] };
  assert.equal(sinRutaVacia(rut, { filas: [['Sin ruta']], notas: [] })[0], rut);
});

test('Listados con CURP: leyenda de confidencialidad en cada hoja, y desgloses antes de la tabla', async () => {
  const LST = { ref: 'LST-BEN-01', titulo: 'Listado', columnas: ['CURP', 'Nombre del alumno', 'Estado de registro'].map((titulo) => ({ titulo, tipo: 'texto' })) };
  const filas = Array.from({ length: 60 }, (_, i) => [`PRUE${100000 + i}HMCXXX01`, `Alumna Ficticia ${i}`, i % 2 ? 'Preregistro' : 'Registro completo']);
  const pags = await paginas(await generarPdf(LST, { filas, totales: ['TOTAL', '60 alumnos', ''], notas: [] }, meta));
  assert.ok(pags.length > 1);
  for (const pg of pags) assert.match(pg.text, /CONFIDENCIAL: contiene datos personales de menores/);
  assert.match(pags[0].text, /POR ESTADO DE REGISTRO/);
  for (const pg of await paginas(await generarPdf(GRD, datos, meta))) assert.doesNotMatch(pg.text, /CONFIDENCIAL/);
});

test('Cifras clave y aviso: en la página 1 del PDF y en el Excel', async () => {
  const { generarXlsx } = await import('../../src/services/archivoReporte.js');
  const ExcelJS = (await import('exceljs')).default;
  const d = { ...datos, resumen: [['Alumnos', '100'], ['Grupos', '7']], aviso: 'Solo 5 de 100 alumnos medidos.' };
  const txt = (await paginas(await generarPdf(GRD, d, meta)))[0].text;
  assert.ok(txt.indexOf('Solo 5 de 100') > 0 && txt.indexOf('Solo 5 de 100') < txt.indexOf('% del padrón'), 'aviso antes de la tabla');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await generarXlsx(GRD, d, meta));
  const col = [];
  wb.worksheets[0].eachRow((r) => col.push(r.getCell(1).value));
  assert.ok(col.includes('Alumnos: 100   ·   Grupos: 7') && col.includes(d.aviso));
});

test('Grupo 5: indicador de avance y secciones de desglose en PDF y Excel', async () => {
  const { generarXlsx } = await import('../../src/services/archivoReporte.js');
  const ExcelJS = (await import('exceljs')).default;
  const ACT = {
    ref: 'REP-ACT-07',
    titulo: 'Actividad del Periodo por Plantel',
    columnas: [{ titulo: 'CCT', tipo: 'texto' }, { titulo: 'Alumnos activos', tipo: 'numero' }, { titulo: '% avance de expedientes', tipo: 'porcentaje' }, { titulo: 'Avance', tipo: 'texto' }],
  };
  const sec = {
    titulo: 'Bajo peso y sobrepeso por ruta',
    hoja: 'Por ruta',
    columnas: [{ titulo: 'Ruta', tipo: 'texto' }, { titulo: 'Bajo peso', tipo: 'numero' }],
    filas: [['R-01', 3], ['R-02', 2]],
    totales: ['TOTAL', 5],
  };
  const d = { filas: [['15EPR0001X', 10, 0.9, 'Alto'], ['15EPR0002X', 10, 0.6, 'Medio']], totales: ['TOTAL', 20, 0.75, 'Medio'], notas: [], secciones: [sec] };
  const txt = (await paginas(await generarPdf(ACT, d, meta))).map((p) => p.text).join('\n');
  assert.match(txt, /Alto/);
  assert.match(txt, /Medio/);
  assert.match(txt, /BAJO PESO Y SOBREPESO POR RUTA/);
  assert.match(txt, /TOTAL\s+5/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await generarXlsx(ACT, d, meta));
  assert.deepEqual(wb.worksheets.map((w) => w.name).slice(1), ['Por ruta']);
  const valores = [];
  wb.worksheets[0].eachRow((r) => valores.push(r.getCell(4).text));
  assert.ok(valores.includes('● Alto') && valores.includes('● Medio'));
});
