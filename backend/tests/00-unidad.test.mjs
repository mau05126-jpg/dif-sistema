// Pruebas unitarias (sin API ni base de datos): reglas puras que usan los módulos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curpSintetica, digitoCurp } from './helpers.mjs';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { cicloEscolarDe, ciclosHistoricos, rangoDeCiclo, validarCiclo, validarPeriodo } from '../src/utils/cicloEscolar.js';
import { generarPdf, generarXlsx } from '../src/services/archivoReporte.js';
import { LISTADOS, describirFiltros, totalesListado } from '../src/services/listadosNominales.js';
import { cifrarArchivo, descifrarArchivo } from '../src/scripts/respaldoCifrado.js';

const { cifrar, descifrar, estaCifrado, hashBusqueda } = await import('../src/utils/cifrado.js');

test('Ciclo escolar: agosto inicia ciclo nuevo, julio pertenece al anterior', () => {
  assert.equal(cicloEscolarDe(new Date(2026, 7, 1)), '2026-2027');
  assert.equal(cicloEscolarDe(new Date(2026, 6, 31)), '2025-2026');
  assert.deepEqual(ciclosHistoricos(new Date(2026, 10, 29)), ['2025-2026', '2024-2025']);
});

test('Ciclo escolar: validación de formato, años consecutivos y rango', () => {
  const hoy = new Date(2026, 10, 29);
  assert.equal(validarCiclo('', hoy).ciclo, '2026-2027');
  assert.equal(validarCiclo('2024-2025', hoy).ciclo, '2024-2025');
  assert.ok(validarCiclo('2026', hoy).error);
  assert.ok(validarCiclo('2025-2027', hoy).error);
  assert.ok(validarCiclo('2019-2020', hoy).error);
});

test('CURP: el dígito verificador RENAPO se calcula y detecta alteraciones', () => {
  const curp = curpSintetica();
  assert.equal(curp.length, 18);
  assert.equal(curp[17], digitoCurp(curp.slice(0, 17)));
  const alterada = curp.slice(0, 17) + ((Number(curp[17]) + 1) % 10);
  assert.notEqual(alterada[17], digitoCurp(alterada.slice(0, 17)));
});

test('Cifrado AES-256-GCM: ida y vuelta, IV aleatorio y hash determinista', () => {
  const curp = curpSintetica('B');
  const a = cifrar(curp);
  const b = cifrar(curp);
  assert.ok(estaCifrado(a));
  assert.notEqual(a, curp);
  assert.notEqual(a, b, 'cada cifrado usa un IV distinto');
  assert.equal(descifrar(a), curp);
  assert.equal(hashBusqueda(curp), hashBusqueda(curp));
  assert.notEqual(hashBusqueda(curp), hashBusqueda(curpSintetica('C')));
});

test('Periodo de reportes: validación, inclusión del ciclo y fechas inexistentes', () => {
  assert.deepEqual(rangoDeCiclo('2026-2027'), { inicio: '2026-08-01', fin: '2027-07-31' });
  assert.deepEqual(validarPeriodo('', '', '2026-2027'), { periodo: null });
  assert.deepEqual(validarPeriodo('2026-11-01', '2026-11-30', '2026-2027').periodo, { inicio: '2026-11-01', fin: '2026-11-30' });
  assert.deepEqual(validarPeriodo('2026-11-01', '', '2026-2027').periodo, { inicio: '2026-11-01', fin: '2027-07-31' });
  assert.deepEqual(validarPeriodo('', '2026-09-15', '2026-2027').periodo, { inicio: '2026-08-01', fin: '2026-09-15' });
  assert.ok(validarPeriodo('2026-02-30', '', '2026-2027').error, 'fecha inexistente');
  assert.ok(validarPeriodo('15/11/2026', '', '2026-2027').error, 'formato');
  assert.ok(validarPeriodo('2026-12-01', '2026-11-01', '2026-2027').error, 'inicio posterior al fin');
});

test('Listado nominal: genera PDF y XLSX reales con encabezado, filtros, periodo y totales', async () => {
  const reporte = LISTADOS.alumnosPlantel;
  const filas = [[1, curpSintetica('A'), 'ALUMNA PRUEBA UNO', '2°', 'B', 'Registro completo', 'Pendiente', '']];
  const datos = { filas, totales: totalesListado(reporte.columnas, filas.length), notas: ['Nota de prueba'] };
  const meta = {
    folio: 'LST-ALU-2026-00001', ciclo: '2026-2027', periodo: { inicio: '2026-11-01', fin: '2026-11-30' },
    subtitulo: describirFiltros([['Ruta', 'NORTE'], ['Grado', '']]), fecha: new Date(), autor: 'QA', rol: 'operador',
  };
  assert.equal(meta.subtitulo, 'Filtros: Ruta: NORTE');
  const pdf = await generarPdf(reporte, datos, meta);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await generarXlsx(reporte, datos, meta);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(xlsx);
  const celdas = [];
  libro.worksheets[0].eachRow((r) => celdas.push(r.values.slice(1).map(String)));
  assert.ok(celdas.some((r) => r[0].includes('Periodo del 01/11/2026 al 30/11/2026')));
  assert.ok(celdas.some((r) => r[0] === 'Filtros: Ruta: NORTE'));
  assert.ok(celdas.some((r) => r[1] === filas[0][1]));
  assert.ok(celdas.some((r) => r[0] === 'TOTAL' && r[1] === '1 alumnos'), 'texto en columna numérica se conserva');
});

test('Respaldo cifrado: ida y vuelta idéntica; llave incorrecta o archivo alterado no se descifran', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dif-respaldo-'));
  try {
    const original = Buffer.concat([Buffer.from('-- MySQL dump\nINSERT INTO x VALUES (1);\n'), randomBytes(200000)]);
    const llave = randomBytes(32);
    await writeFile(path.join(dir, 'r.sql'), original);
    await cifrarArchivo(path.join(dir, 'r.sql'), path.join(dir, 'r.sql.enc'), llave);
    const cifrado = await readFile(path.join(dir, 'r.sql.enc'));
    assert.equal(cifrado.subarray(0, 8).toString(), 'DIFRESP1');
    assert.ok(!cifrado.includes(Buffer.from('INSERT INTO')), 'sin texto en claro');
    await descifrarArchivo(path.join(dir, 'r.sql.enc'), path.join(dir, 'ok.sql'), llave);
    assert.ok((await readFile(path.join(dir, 'ok.sql'))).equals(original));
    await assert.rejects(descifrarArchivo(path.join(dir, 'r.sql.enc'), path.join(dir, 'mal.sql'), randomBytes(32)));
    cifrado[100] ^= 0xff;
    await writeFile(path.join(dir, 'alterado.enc'), cifrado);
    await assert.rejects(descifrarArchivo(path.join(dir, 'alterado.enc'), path.join(dir, 'alt.sql'), llave));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
