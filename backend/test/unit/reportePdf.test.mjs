import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emisor, textoSeguro } from '../../src/services/pdf/formato.js';
import { esDatosPrueba, esHorizontal, generarPdf, prepararVista } from '../../src/services/pdf/generarPdf.js';

// Datos ficticios (CURP con prefijo PRUE).
const t = (titulo) => ({ titulo, tipo: 'texto' });
const BEN = {
  ref: 'LST-BEN-01',
  titulo: 'Padrón Nominal de Beneficiarios',
  columnas: ['CURP', 'Nombre del alumno', 'CCT', 'Escuela', 'Turno', 'Ruta', 'Grado', 'Grupo', 'Tutor', 'Estado de registro'].map(t),
};
const fila = ['PRUE000000HMCXXX01', 'Ñoño Güemes Peña', '15EPR0001X', 'Primaria Benito Juárez', 'Matutino', 'R-01', '3', 'A', 'Tutora Ficticia', 'Preregistro'];

test('UTF-8: acentos, Ñ y Ü se conservan; lo que la fuente no tiene se sustituye', () => {
  assert.equal(textoSeguro('Ñoño Güemes Ángel Ünger áéíóú'), 'Ñoño Güemes Ángel Ünger áéíóú');
  assert.equal(textoSeguro('IMC ≥ 20 → alto'), 'IMC >= 20 -> alto');
  assert.equal(textoSeguro('Ñ'), 'Ñ', 'forma descompuesta se normaliza');
});

test('Emitió: nombre completo y rol; solo el rol si la cuenta no tiene nombre de persona', () => {
  assert.equal(emisor({ autor: 'LAURA MÉNDEZ DE LA ROSA', rol: 'operador' }), 'Laura Méndez de la Rosa, Operador');
  assert.equal(emisor({ autor: 'ADMINISTRADOR', rol: 'admin' }), 'Administrador');
});

test('LST-BEN-01: orden de columnas del tema y número de renglón', () => {
  const v = prepararVista(BEN, { filas: [fila] });
  assert.deepEqual(v.columnas.map((c) => c.titulo), ['No.', 'CURP', 'Nombre', 'Grado', 'Grupo', 'CCT', 'Escuela', 'Turno', 'Ruta', 'Tutor', 'Estado']);
  assert.deepEqual(v.filas[0], [1, fila[0], fila[1], '3', 'A', fila[2], fila[3], 'Matutino', 'R-01', 'Tutora Ficticia', 'Preregistro']);
  assert.ok(esHorizontal(v.columnas));
  assert.ok(!esHorizontal([t('Clasificación'), t('Rango')].map((c) => ({ ...c, clave: c.titulo }))));
});

test('Datos de prueba: se detectan por CURP ficticia; datos reales no llevan marca', () => {
  assert.ok(esDatosPrueba(BEN, { filas: [fila] }, {}));
  assert.ok(!esDatosPrueba(BEN, { filas: [['ABCD000000HMCXXX01', ...fila.slice(1)]] }, {}));
});

test('Genera el PDF (A4) aun con celdas vacías y texto largo', async () => {
  const largo = 'Nombre Larguísimo '.repeat(12);
  const datos = { filas: [fila, [null, largo, '', '', undefined, '', '', '', largo, 'Registro completo']], totales: ['TOTAL', '2 alumnos'], notas: ['Nota'] };
  const pdf = await generarPdf(BEN, datos, { folio: 'LST-BEN-2026-00001', ciclo: '2026-2027', fecha: new Date(), autor: 'Ana Pérez', rol: 'admin' });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 841\.89 595\.28\]/, 'A4 horizontal');
});
