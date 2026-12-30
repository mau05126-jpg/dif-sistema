// Formato de Registro del DIFEM en PDF DIGITAL (services/formatoDigital.js).
// Reproduce cómo lo genera la plataforma: primero TODAS las etiquetas y después TODOS los
// datos, cada uno en su posición. Personas, claves y teléfonos ficticios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { analizarFormatoRegistro, curpDigitoValido } from '../../src/services/extraccionRegistro.js';
import { renglonesPorPosicion } from '../../src/services/formatoDigital.js';

const conDigito = (base) => [...'0123456789'].map((d) => base + d).find(curpDigitoValido);
const CURP_ALUMNO = conDigito('MUXF210623HMCXXCA');
const CURP_TUTOR = conDigito('XAPF900908MMCXXC0');

const TITULOS = [
  [196, 781, 'FORMATO DE REGISTRO DE POSIBLE PERSONA BENEFICIARIA'],
  [281, 760, 'DATOS DE LA ESCUELA'],
  [239, 689, 'DATOS DE POSIBLE PERSONA BENEFICIARIA'],
  [95, 453, 'DATOS DE LA PERSONA RESPONSABLE DE LA POSIBLE PERSONA BENEFICIARIA (PADRE, MADRE, TUTORA O TUTOR)'],
];
const ETIQUETAS = [
  [491, 737, 'Municipio:'], [402, 737, 'Inegi:'], [98, 700, 'Turno:'], [210, 713, 'Grupo:'], [97, 713, 'Grado:'],
  [66, 725, 'N. de la Escuela:'], [97, 737, 'C.C.T.:'], [387, 725, 'Localidad:'],
  [65, 665, 'Apellido Paterno:'], [64, 653, 'Apellido Materno:'], [84, 641, 'Nombre(s):'], [97, 629, 'CURP:'],
  [387, 556, 'Municipio:'], [387, 581, 'Localidad:'], [520, 568, 'Código Postal:'], [101, 604, 'Peso:'], [221, 604, 'Estatura:'],
  [59, 542, 'Grado de Estudios:'], [401, 666, 'Calle:'], [380, 654, 'No. Exterior:'], [393, 568, 'Colonia:'], [365, 517, 'Teléfono Celular:'],
  [387, 351, 'Localidad:'], [387, 326, 'Municipio:'], [401, 429, 'Calle:'], [393, 339, 'Colonia:'], [366, 289, 'Teléfono Celular:'],
  [97, 272, 'CURP:'], [84, 380, 'Nombre(s):'], [64, 393, 'Apellido Materno:'], [65, 405, 'Apellido Paterno:'],
];
const DATOS = [
  [129, 737, '15XQA0008Z'], [237, 737, 'PREESCOLAR'], [129, 725, 'PLANTEL FICTICIO QA'], [129, 700, 'MATUTINO'], [237, 713, 'A'], [129, 713, 'TERCERO'],
  [430, 737, '74'], [528, 737, 'SAN FELIPE DEL PROGRESO'], [430, 725, 'LOCALIDAD ESCUELA'],
  [129, 665, 'MUÑOZ'], [129, 653, 'XICO'], [129, 641, 'FICTICIO JOSÉ'], [129, 629, CURP_ALUMNO],
  [430, 665, 'S/C'], [430, 655, 'S/D'], [430, 581, 'PEÑA FICTICIA'], [430, 568, 'PEÑA FICTICIA'], [568, 568, '50600'], [430, 556, 'SAN FELIPE DEL PROGRESO'],
  [129, 604, '15.0'], [252, 604, '110.0'], [129, 543, 'TERCERO'], [429, 517, '5500000001'],
  [129, 405, 'XANA'], [129, 393, 'PRUEBA'], [129, 380, 'FICTICIA'], [129, 272, CURP_TUTOR],
  [430, 428, 'S/C'], [430, 352, 'PEÑA FICTICIA'], [430, 340, 'PEÑA FICTICIA'], [430, 327, 'SAN FELIPE DEL PROGRESO'], [430, 288, '5500000002'],
];

async function pdf(textos) {
  const doc = new PDFDocument({ size: [640, 842], margin: 0 });
  const partes = [];
  doc.on('data', (p) => partes.push(p));
  const fin = new Promise((ok) => doc.on('end', ok));
  for (const [x, y, t] of textos) doc.fontSize(6).text(t, x, 842 - y, { lineBreak: false });
  doc.end();
  await fin;
  return Buffer.concat(partes);
}

test('Etiquetas primero y datos después: cada dato queda en su campo', async () => {
  const r = await analizarFormatoRegistro(await pdf([...TITULOS, ...ETIQUETAS, ...DATOS]), { escuelaPorCct: async () => null });
  assert.equal(r.requiereOcr, false);
  const f = r.sugerenciaFicha;
  const esperado = {
    nombre: 'FICTICIO JOSÉ', apellido_paterno: 'MUÑOZ', apellido_materno: 'XICO', curp: CURP_ALUMNO, escuela_cct: '15XQA0008Z',
    grado: '3', grupo: 'A', peso: 15, talla: 110, tutor_nombre: 'FICTICIA XANA PRUEBA', tutor_curp: CURP_TUTOR, tutor_telefono: '5500000002',
  };
  for (const [k, v] of Object.entries(esperado)) assert.equal(f[k], v, k);
  assert.match(f.municipio, /san felipe del progreso/i);
  // Colonia y localidad iguales: aparece una vez, no se pierde; "S/C" no es una calle.
  assert.equal(f.direccion, 'LOC. PEÑA FICTICIA, C.P. 50600');
});

test('Casillas vacías: el campo queda vacío, nunca con el texto de otra etiqueta', async () => {
  const sin = new Set(['XICO', '15.0', CURP_TUTOR, 'XANA', 'PRUEBA', 'FICTICIA', '5500000002']);
  const r = await analizarFormatoRegistro(await pdf([...TITULOS, ...ETIQUETAS, ...DATOS.filter((d) => !sin.has(d[2]))]), {});
  const f = r.sugerenciaFicha;
  assert.equal(f.apellido_paterno, 'MUÑOZ');
  assert.equal(f.apellido_materno, null);
  assert.equal(f.talla, 110);
  for (const k of ['peso', 'tutor_nombre', 'tutor_curp']) assert.equal(f[k], undefined, k);
});

test('Un dato se une a la etiqueta más cercana de su izquierda, no a la de otra columna', () => {
  const r = renglonesPorPosicion([
    { x: 10, y: 100, texto: 'Peso:' }, { x: 200, y: 101, texto: 'Calle:' }, { x: 230, y: 99, texto: 'SOL' }, { x: 40, y: 100, texto: '20' },
  ]);
  assert.deepEqual(r.map((x) => x.texto).sort(), ['Calle: SOL', 'Peso: 20']);
});
