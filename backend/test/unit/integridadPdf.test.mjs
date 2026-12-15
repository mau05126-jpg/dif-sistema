// Integridad del PDF (grupo 2): ningún renglón se pierde al paginar, la numeración es
// consecutiva y las fuentes van incrustadas. Datos ficticios (CURP con prefijo PRUE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFParse } from 'pdf-parse';
import { generarPdf, verificarPaginacion } from '../../src/services/pdf/generarPdf.js';

const t = (titulo) => ({ titulo, tipo: 'texto' });
const BEN = {
  ref: 'LST-BEN-01',
  titulo: 'Padrón Nominal de Beneficiarios',
  columnas: ['CURP', 'Nombre del alumno', 'CCT', 'Escuela', 'Turno', 'Ruta', 'Grado', 'Grupo', 'Tutor', 'Estado de registro'].map(t),
};
const curp = (i) => `PRUE${String(100000 + i).slice(-6)}HMCXXX${String(i % 100).padStart(2, '0')}`;
// Nombres de largo variable para forzar renglones de 1 y 2 líneas en los cortes de página.
const fila = (i) => [
  curp(i), i % 7 ? 'Alumna Ficticia Peña' : 'Alumno Ficticio de Nombre Muy Largo Para Probar Dos Renglones', `15EPR${4000 + (i % 30)}X`,
  i % 3 ? 'Primaria Ficticia' : 'Escuela Primaria Ficticia con Nombre Largo', 'Matutino', 'R-01', '1', 'A', 'Tutor Ficticio Núñez', 'Registro completo',
];
const meta = { folio: 'LST-BEN-2026-00001', ciclo: '2026-2027', fecha: new Date('2026-12-15T10:30:00-06:00'), autor: 'Ana Pérez', rol: 'admin' };

async function texto(pdf) {
  const p = new PDFParse({ data: pdf });
  const { text } = await p.getText();
  await p.destroy();
  return text;
}

test('Paginación: los 150 renglones aparecen una vez, en orden, del 1 al 150', async () => {
  const filas = Array.from({ length: 150 }, (_, i) => fila(i));
  const pdf = await generarPdf(BEN, { filas, totales: ['TOTAL', '150 alumnos'], notas: [] }, meta);
  const txt = await texto(pdf);
  const numeros = [...txt.matchAll(/^(\d{1,3})\s+PRUE\d{6}/gm)].map((m) => Number(m[1]));
  assert.deepEqual(numeros, Array.from({ length: 150 }, (_, i) => i + 1));
  const curps = txt.match(/PRUE\d{6}HMCXXX\d\d/g);
  assert.equal(new Set(curps).size, 150);
});

test('Fuentes: Liberation Sans y Liberation Mono incrustadas; ninguna fuente sin incrustar', async () => {
  const pdf = await generarPdf(BEN, { filas: [fila(1)], totales: ['TOTAL', '1 alumnos'], notas: [] }, meta);
  const raw = pdf.toString('latin1');
  assert.match(raw, /\/BaseFont \/[A-Z]{6}\+LiberationSans/);
  assert.match(raw, /\/BaseFont \/[A-Z]{6}\+LiberationMono/);
  assert.ok((raw.match(/\/FontFile2/g) || []).length >= 2, 'archivos de fuente incrustados');
  assert.doesNotMatch(raw, /\/BaseFont \/(Helvetica|Courier)/, 'sin fuentes estándar no incrustadas');
});

test('verificarPaginacion rechaza huecos, repetidos y renglones sin dibujar', () => {
  verificarPaginacion([{ desde: 1, hasta: 10 }, { desde: 11, hasta: 12 }, { desde: null }], 12, 12);
  assert.throws(() => verificarPaginacion([{ desde: 1, hasta: 5 }, { desde: 7, hasta: 12 }], 11, 12), /esperaba el renglón 6/);
  assert.throws(() => verificarPaginacion([{ desde: 1, hasta: 5 }, { desde: 5, hasta: 12 }], 13, 12), /esperaba el renglón 6/);
  assert.throws(() => verificarPaginacion([{ desde: 1, hasta: 11 }], 11, 12), /11 renglones dibujados de 12/);
});
