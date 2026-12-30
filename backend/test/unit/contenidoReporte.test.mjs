// Calidad de datos en los archivos (grupo 3): nombres completos (nunca "…"), guion unificado
// para lo que no tiene dato en PDF y Excel, y un solo encabezado de tabla por página. Datos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { PDFParse } from 'pdf-parse';
import { generarPdf, generarXlsx } from '../../src/services/archivoReporte.js';

const t = (titulo) => ({ titulo, tipo: 'texto' });
const BEN = {
  ref: 'LST-BEN-01',
  titulo: 'Padrón Nominal de Beneficiarios',
  columnas: ['CURP', 'Nombre del alumno', 'CCT', 'Escuela', 'Turno', 'Ruta', 'Grado', 'Grupo', 'Tutor', 'Estado de registro'].map(t),
};
const LARGO = 'María de los Ángeles Guadalupe Concepción Hernández-Ordóñez y Núñez de Arce';
const filas = Array.from({ length: 40 }, (_, i) => [
  i === 3 ? '' : `PRUE${String(100000 + i)}HMCXXX${String(i).padStart(2, '0')}`,
  i % 5 ? 'Alumna Ficticia' : LARGO,
  '15EPR4000X', 'Escuela Primaria Federal Rural Licenciado Adolfo López Mateos Turno Matutino', '', 'R-01', '1', null, 'Tutor Ficticio', 'Registro completo',
]);
const datos = { filas, totales: ['TOTAL', '40 alumnos'], notas: [] };
const meta = { folio: 'LST-BEN-2026-00002', ciclo: '2026-2027', fecha: new Date('2026-12-15T10:30:00-06:00'), autor: 'Ana Pérez', rol: 'admin' };

test('PDF: nombres completos sin "…", guion con su nota donde no hay dato y un encabezado por página', async () => {
  const p = new PDFParse({ data: await generarPdf(BEN, datos, meta) });
  const { text, pages } = await p.getText();
  await p.destroy();
  assert.doesNotMatch(text, /…/);
  assert.match(text.replace(/\s+/g, ' '), /Concepción Hernández-Ordóñez y Núñez de Arce/);
  assert.ok((text.match(/—/g) || []).length > filas.length, 'turno y grupo vacíos en cada renglón');
  assert.match(text, /El guion \(—\) indica que no hay dato capturado/);
  for (const pg of pages) assert.ok((pg.text.match(/No\.\s+CURP/g) || []).length <= 1, `página ${pg.num}`);
});

test('Excel: toda celda de datos vacía lleva guion', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await generarXlsx(BEN, datos, meta));
  const ws = wb.worksheets[0];
  let fila = 0;
  ws.eachRow((r, n) => { if (r.getCell(1).value === 'CURP') fila = n; });
  assert.ok(fila > 0, 'encabezado de tabla');
  const r4 = ws.getRow(fila + 4); // renglón con CURP, turno y grupo vacíos
  assert.equal(r4.getCell(1).value, '—');
  assert.equal(r4.getCell(5).value, '—');
  assert.equal(r4.getCell(8).value, '—');
  assert.equal(ws.getRow(fila + 1).getCell(2).value, LARGO);
});
