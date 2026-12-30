// Aviso de escaneo con baja resolución (services/calidadEscaneo.js). Imágenes en blanco, sin datos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import PDFDocument from 'pdfkit';
import { pppDeImagenes, resolucionEscaneo } from '../../src/services/calidadEscaneo.js';

async function pdf(ppp, tamano = [612, 792]) {
  const lienzo = createCanvas(Math.round(8.5 * ppp), 11 * ppp);
  const doc = new PDFDocument({ size: tamano, margin: 0 });
  const partes = [];
  doc.on('data', (p) => partes.push(p));
  const fin = new Promise((ok) => doc.on('end', ok));
  if (ppp) doc.image(lienzo.toBuffer('image/jpeg', 60), 0, 0, { width: tamano[0] });
  doc.end();
  await fin;
  return Buffer.concat(partes);
}

test('150 y 200 ppp: baja; 300 ppp: suficiente, sin importar el tamaño de hoja declarado', async () => {
  for (const [ppp, baja] of [[150, true], [200, true], [300, false]]) {
    const r = await resolucionEscaneo(await pdf(ppp));
    assert.equal(r.ppp, ppp);
    assert.equal(r.baja, baja, `${ppp} ppp`);
  }
  assert.equal((await resolucionEscaneo(await pdf(300, [2550, 3300]))).baja, false);
});

test('Página en tiras: se suman; sin imágenes o PDF dañado: null, sin error', async () => {
  assert.equal(pppDeImagenes([{ width: 2550, height: 1650 }, { width: 2550, height: 1650 }]), 300);
  assert.equal(pppDeImagenes([]), null);
  assert.equal(await resolucionEscaneo(Buffer.from('no es un pdf')), null);
});
