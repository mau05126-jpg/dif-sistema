// OCR DEL FORMATO DE REGISTRO (Tesseract.js): cuándo se activa el OCR, el umbral de
// confianza del 85 % por campo, las reglas fuertes que marcan un campo "por
// confirmar", y el bloqueo del guardado (422 + pendientesOcr) hasta que el operador
// confirme o corrija los campos críticos.
//
// Para que los casos sean exactos (84 % frente a 85 %), el motor de OCR
// (services/ocrPdf.js) se sustituye por uno que devuelve renglones con la confianza
// que fija cada prueba. Todo lo demás es el código real: pdf-parse, el analizador del
// formato DIFEM, extraccionRegistro, el controlador registro-pdf y MySQL. Con
// QA_OCR_REAL=1 se corre además Tesseract.js de verdad sobre un formato escaneado
// sintético (descarga los datos del idioma español de internet y tarda 2–3 minutos).
//
// Datos: plantel 15XQA0008Z y CURP XXQ… sintéticas; limpiarDatosDePrueba() borra los
// alumnos, el expediente y su archivo. Los eventos de auditoría se conservan.
import { after, before, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cerrarDb, contarActivos, cuenta, curpSintetica, db, digitoCurp, limpiarDatosDePrueba, pdfConImagen, pdfConTexto, plantel, api,
} from './helpers.mjs';

// ---- Motor de OCR simulado -------------------------------------------------
const llamadasOcr = [];
let lineasOcr = [];
mock.module(new URL('../src/services/ocrPdf.js', import.meta.url).href, {
  namedExports: {
    ocrPdf: async (_buffer, opciones = {}) => {
      llamadasOcr.push(opciones);
      const confianza = lineasOcr.length ? Math.min(...lineasOcr.flatMap((l) => l.palabras.map((p) => p.confianza))) : 0;
      return { paginas: [{ numero: 1, confianza, lineas: lineasOcr }], ms: 1 };
    },
  },
});
const { analizarFormatoRegistro } = await import('../src/services/extraccionRegistro.js');
const { analizarFormatoDifem } = await import('../src/services/parserDifemOcr.js');

const p = plantel(8);
const escuelaPorCct = async (cct) => (cct === p.cct ? { cct: p.cct, nombre: p.nombre, nivel: p.nivel, turno: p.turno } : null);

// CURP sintéticas cuyas 4 iniciales corresponden a los nombres del formato:
// paterno XQZTR (X + sin vocal interna = X), materno Q…, nombre O… / T… / S…
const curpTutor = (() => {
  const base = 'XXQT900101MMCQZX0';
  return base + digitoCurp(base);
})();
const alterarDigito = (curp) => curp.slice(0, 17) + ((Number(curp[17]) + 1) % 10);

const renglon = (texto, confianza = 96) => ({ texto, palabras: texto.split(' ').map((w) => ({ texto: w, confianza })) });
// Etiqueta legible (96 %) y valor con la confianza indicada.
const campo = (etiqueta, valor, confianza) => ({
  texto: `${etiqueta} ${valor}`,
  palabras: [...etiqueta.split(' ').map((w) => ({ texto: w, confianza: 96 })), ...valor.split(' ').map((w) => ({ texto: w, confianza }))],
});

/** Renglones del Formato de Registro DIFEM tal como los entrega el OCR. */
function formato({ cct = p.cct, alumno = {}, tutor = {}, conf = {} } = {}) {
  const a = { paterno: 'XQZTR', materno: 'QAPRUEBA', nombre: 'OCRQA', curp: curpSintetica('O'), ...alumno };
  const t = { paterno: 'XQZTR', materno: 'QATUTOR', nombre: 'TOMASAQA', curp: curpTutor, ...tutor };
  const c = { nombres: 96, curp: 96, cct: 96, grado: 96, tutor: 96, ...conf };
  return [
    renglon('FORMATO DE REGISTRO DE POSIBLE PERSONA BENEFICIARIA'),
    renglon('DATOS DE LA ESCUELA'),
    campo('C.C.T:', cct, c.cct),
    campo('Grado:', '2', c.grado),
    campo('Grupo:', 'B', 96),
    renglon('DATOS DE POSIBLE PERSONA BENEFICIARIA'),
    campo('Apellido Paterno:', a.paterno, c.nombres),
    campo('Apellido Materno:', a.materno, c.nombres),
    campo('Nombre(s):', a.nombre, c.nombres),
    ...(a.curp ? [campo('CURP:', a.curp, c.curp)] : []),
    renglon('DATOS DE LA PERSONA RESPONSABLE DE LA POSIBLE PERSONA BENEFICIARIA'),
    campo('Apellido Paterno:', t.paterno, c.tutor),
    campo('Apellido Materno:', t.materno, c.tutor),
    campo('Nombre(s):', t.nombre, c.tutor),
    campo('CURP:', t.curp, c.tutor),
  ];
}

/** Analiza un "escaneo" (página sin texto) cuyo OCR devuelve `lineas`. */
async function analizarEscaneo(lineas) {
  lineasOcr = lineas;
  return analizarFormatoRegistro(pdfConTexto(['']), { escuelaPorCct });
}

const CRITICOS = ['curp', 'nombre', 'apellido_paterno', 'apellido_materno', 'tutor_curp', 'tutor_nombre', 'escuela_cct'];
const NOMBRES = ['apellido_materno', 'apellido_paterno', 'nombre'];
const criticosPendientes = (r) => r.ocr.porConfirmar.filter((k) => CRITICOS.includes(k)).sort();

// ---- 1. Activación del OCR ---------------------------------------------------
describe('OCR · activación según la capa de texto del PDF (~20 caracteres útiles por página)', () => {
  const letras = (n) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, n);
  const casos = [
    [[letras(20)], 20, false],
    [[letras(19)], 19, true],
    [[''], 0, true],
    [[letras(20), letras(20)], 40, false],
    [[letras(20), letras(19)], 39, true],
  ];
  for (const [paginas, caracteres, ocr] of casos) {
    test(`${paginas.length} pág., ${caracteres} caracteres → ${ocr ? 'aplica OCR (Tesseract)' : 'texto directo, sin OCR'}`, async () => {
      lineasOcr = [];
      const antes = llamadasOcr.length;
      const r = await analizarFormatoRegistro(pdfConTexto(paginas), { escuelaPorCct });
      assert.equal(r.caracteresDeTexto, caracteres);
      assert.equal(r.capaDeTexto, !ocr);
      assert.equal(r.requiereOcr, ocr);
      assert.equal(llamadasOcr.length > antes, ocr, 'el motor de OCR solo se invoca sin capa de texto');
      assert.equal(r.ocr?.usado === true, ocr);
    });
  }

  test('OCR_HABILITADO=false: se marca requiereOcr pero no se invoca Tesseract', async () => {
    const previo = process.env.OCR_HABILITADO;
    process.env.OCR_HABILITADO = 'false';
    try {
      const antes = llamadasOcr.length;
      const r = await analizarFormatoRegistro(pdfConTexto(['']), { escuelaPorCct });
      assert.equal(r.requiereOcr, true);
      assert.equal(llamadasOcr.length, antes);
      assert.equal(r.ocr, undefined);
    } finally {
      if (previo === undefined) delete process.env.OCR_HABILITADO;
      else process.env.OCR_HABILITADO = previo;
    }
  });
});

// ---- 2. Umbral del 85 % y reglas fuertes ------------------------------------
describe('OCR · umbral de confianza del 85 % y campos "por confirmar"', () => {
  test('Formato completo y legible (96 %): ningún campo por confirmar; la ficha se precarga', async () => {
    const r = await analizarEscaneo(formato());
    assert.equal(r.ocr.usado, true);
    assert.equal(r.ocr.formatoDifem, true);
    assert.deepEqual(r.ocr.porConfirmar, []);
    assert.equal(r.sugerenciaFicha.curp, curpSintetica('O'));
    assert.equal(r.sugerenciaFicha.tutor_curp, curpTutor);
    assert.equal(r.sugerenciaFicha.escuela_cct, p.cct);
    assert.equal(r.sugerenciaFicha.nombre, 'OCRQA');
  });

  test('Sin regla fuerte (alumno sin CURP legible): nombres al 84 % → por confirmar', async () => {
    const r = await analizarEscaneo(formato({ alumno: { curp: null }, conf: { nombres: 84 } }));
    assert.equal(r.ocr.campos.nombre.confianza, 84);
    assert.equal(r.ocr.campos.nombre.verificado, false);
    assert.deepEqual(criticosPendientes(r), NOMBRES);
  });

  test('Sin regla fuerte: nombres exactamente al 85 % → NO quedan por confirmar (umbral estricto < 85)', async () => {
    const r = await analizarEscaneo(formato({ alumno: { curp: null }, conf: { nombres: 85 } }));
    assert.equal(r.ocr.campos.nombre.confianza, 85);
    assert.deepEqual(criticosPendientes(r), []);
  });

  test('Campo no crítico (grado): 84 % → por confirmar; 85 % → no', async () => {
    assert.ok((await analizarEscaneo(formato({ conf: { grado: 84 } }))).ocr.porConfirmar.includes('grado'));
    assert.ok(!(await analizarEscaneo(formato({ conf: { grado: 85 } }))).ocr.porConfirmar.includes('grado'));
  });

  test('Regla fuerte cumplida pesa más que la confianza: CURP, nombres, tutor y CCT al 40 % no quedan por confirmar', async () => {
    const r = await analizarEscaneo(formato({ conf: { nombres: 40, curp: 40, cct: 40, tutor: 40 } }));
    assert.equal(r.ocr.campos.curp.confianza, 40);
    assert.equal(r.ocr.campos.curp.verificado, true, 'dígito verificador RENAPO');
    assert.equal(r.ocr.campos.nombre.verificado, true, 'iniciales coinciden con la CURP');
    assert.equal(r.ocr.campos.escuela_cct.verificado, true, 'CCT en el catálogo');
    assert.deepEqual(criticosPendientes(r), []);
  });

  test('Regla fallida con 99 %: CURP con dígito verificador incorrecto → por confirmar y checklist "revisar"', async () => {
    const r = await analizarEscaneo(formato({ alumno: { curp: alterarDigito(curpSintetica('O')) }, conf: { curp: 99 } }));
    assert.equal(r.ocr.campos.curp.verificado, false);
    assert.ok(r.ocr.porConfirmar.includes('curp'));
    assert.equal(r.checklist.find((c) => c.campo === 'curp_alumno').estado, 'revisar');
  });

  test('Regla fallida con 99 %: iniciales del nombre distintas a la CURP → nombre y apellidos por confirmar', async () => {
    const r = await analizarEscaneo(formato({ alumno: { nombre: 'NOELQA' }, conf: { nombres: 99 } }));
    assert.deepEqual(criticosPendientes(r), NOMBRES);
    assert.equal(r.checklist.find((c) => c.campo === 'nombre_alumno').estado, 'revisar');
  });

  test('Regla fallida con 99 %: CCT que no existe en el catálogo → por confirmar y checklist "revisar"', async () => {
    const r = await analizarEscaneo(formato({ cct: '15XQA0099Z', conf: { cct: 99 } }));
    assert.equal(r.ocr.campos.escuela_cct.verificado, false);
    assert.ok(r.ocr.porConfirmar.includes('escuela_cct'));
    assert.equal(r.checklist.find((c) => c.campo === 'escuela_cct').estado, 'revisar');
  });
});

// ---- 3. Guardado: 422 con pendientesOcr frente a confirmación o corrección -----
describe('Registro por PDF · bloqueo de campos críticos dudosos (controlador real + MySQL)', () => {
  let registrarDesdePdf;
  let poolApp;
  let operador;
  let activosAntes;
  let ultimoEvento;

  before(async () => {
    await limpiarDatosDePrueba();
    activosAntes = await contarActivos();
    assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);
    // El controlador corre en este proceso, con el OCR simulado y la base real.
    ({ registrarDesdePdf } = await import('../src/controllers/registroPdfController.js'));
    ({ default: poolApp } = await import('../src/db/database.js'));
    const [[fila]] = await db().query('SELECT id, nombre, email, rol FROM usuarios WHERE email = ?', [cuenta('operador')[0]]);
    operador = fila;
  });
  after(async () => {
    await limpiarDatosDePrueba();
    assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
    await poolApp?.end();
    await cerrarDb();
  });

  async function registrar(pdf, lineas, { datos, confirmados } = {}) {
    lineasOcr = lineas;
    const req = {
      user: operador,
      file: { buffer: pdf, originalname: 'formato-ocr-qa.pdf' },
      body: {
        ...(datos ? { datos: JSON.stringify(datos) } : {}),
        ...(confirmados ? { ocr_confirmados: JSON.stringify(confirmados) } : {}),
      },
      ip: '127.0.0.1',
      socket: {},
    };
    const res = {
      statusCode: 200,
      body: null,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
    };
    await registrarDesdePdf(req, res);
    return res;
  }
  const maxEvento = async () => Number((await db().query('SELECT COALESCE(MAX(id), 0) AS m FROM auditoria'))[0][0].m);
  const alumnoPorCurp = async (curp) => {
    const { hashBusqueda } = await import('../src/utils/cifrado.js');
    const [[b]] = await db().query('SELECT id, escuela_cct, activo FROM beneficiarios WHERE curp_hash = ?', [hashBusqueda(curp)]);
    return b || null;
  };
  const expedientes = async () => Number((await db().query('SELECT COUNT(*) AS n FROM documentos WHERE escuela_cct = ?', [p.cct]))[0][0].n);

  // Escaneo con nombres ilegibles (70 %) y sin CURP del alumno: la CURP la captura el operador.
  const curpA = curpSintetica('O');
  const pdfA = pdfConTexto(['']);
  const lineasA = formato({ alumno: { curp: null }, conf: { nombres: 70 } });

  test('Sin confirmar ni corregir → 422 con pendientesOcr y NADA se guarda (alumno, expediente, bitácora)', async () => {
    ultimoEvento = await maxEvento();
    const r = await registrar(pdfA, lineasA, { datos: { curp: curpA } });
    assert.equal(r.statusCode, 422, JSON.stringify(r.body));
    assert.deepEqual([...r.body.pendientesOcr].sort(), NOMBRES);
    for (const k of NOMBRES) assert.ok(r.body.errores.some((e) => e.startsWith(`${k}: lectura OCR con 70 % de confianza sin confirmar`)), k);
    assert.equal(await alumnoPorCurp(curpA), null);
    assert.equal(await expedientes(), 0);
    assert.equal(await maxEvento(), ultimoEvento);
  });

  test('Confirmando solo una parte → 422 solo con las no confirmadas', async () => {
    const r = await registrar(pdfA, lineasA, { datos: { curp: curpA }, confirmados: ['nombre'] });
    assert.equal(r.statusCode, 422);
    assert.deepEqual([...r.body.pendientesOcr].sort(), ['apellido_materno', 'apellido_paterno']);
    assert.equal(await alumnoPorCurp(curpA), null);
  });

  test('Confirmando los campos dudosos (ocr_confirmados) → 201: alumno, expediente y bitácora', async () => {
    const r = await registrar(pdfA, lineasA, { datos: { curp: curpA }, confirmados: NOMBRES });
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    assert.equal(r.body.accion, 'creado');
    const b = await alumnoPorCurp(curpA);
    assert.ok(b, 'el alumno quedó guardado');
    assert.equal(b.escuela_cct, p.cct);
    assert.equal(await expedientes(), 1);
    const [eventos] = await db().query('SELECT accion, tabla_afectada, detalles FROM auditoria WHERE id > ? ORDER BY id', [ultimoEvento]);
    assert.deepEqual(eventos.map((e) => `${e.accion}:${e.tabla_afectada}`), ['ALTA:beneficiarios', 'ALTA:documentos']);
    assert.equal(JSON.parse(eventos[0].detalles).origen, 'registro_pdf');
  });

  test('Corrigiendo el valor leído (sin confirmar) también libera el campo; lo no corregido sigue bloqueado', async () => {
    const curpB = curpSintetica('R', '170420', 'M');
    const pdfB = pdfConTexto(['']);
    const lineasB = formato({ alumno: { curp: null, paterno: 'XQZLM', materno: 'QAOTRO', nombre: 'RUTQA' }, conf: { nombres: 60 } });
    const parcial = await registrar(pdfB, lineasB, { datos: { curp: curpB, nombre: 'RUTH QA' } });
    assert.equal(parcial.statusCode, 422);
    assert.deepEqual([...parcial.body.pendientesOcr].sort(), ['apellido_materno', 'apellido_paterno']);
    assert.equal(await alumnoPorCurp(curpB), null);

    const r = await registrar(pdfB, lineasB, { datos: { curp: curpB, nombre: 'RUTH QA', apellido_paterno: 'XQZLMN', apellido_materno: 'QAOTROS' } });
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.correcciones.map((c) => c.campo).sort(), NOMBRES);
    assert.ok(await alumnoPorCurp(curpB));
  });

  test('Regla fallida (CURP leída con dígito incorrecto): confirmarla no basta (422); corregirla sí guarda', async () => {
    const curpS = curpSintetica('S', '160610', 'M');
    const pdfS = pdfConTexto(['']);
    const lineasS = formato({ alumno: { nombre: 'SOFQA', curp: alterarDigito(curpS) }, conf: { curp: 99 } });

    const sinRevisar = await registrar(pdfS, lineasS);
    assert.equal(sinRevisar.statusCode, 422);
    assert.ok(sinRevisar.body.pendientesOcr.includes('curp'));
    assert.ok(sinRevisar.body.errores.includes('curp: dígito verificador incorrecto'));

    // Confirmar una lectura que no pasa el dígito verificador no la vuelve válida.
    const confirmada = await registrar(pdfS, lineasS, { confirmados: ['curp'] });
    assert.equal(confirmada.statusCode, 422);
    assert.deepEqual(confirmada.body.pendientesOcr, []);
    assert.ok(confirmada.body.errores.includes('curp: dígito verificador incorrecto'));
    assert.equal(await alumnoPorCurp(curpS), null);

    const corregida = await registrar(pdfS, lineasS, { datos: { curp: curpS } });
    assert.equal(corregida.statusCode, 201, JSON.stringify(corregida.body));
    assert.ok(await alumnoPorCurp(curpS));
  });
});

// ---- 4. Motor real (opcional) -------------------------------------------------
describe('OCR real con Tesseract.js (QA_OCR_REAL=1)', () => {
  test('Formato escaneado sintético → Tesseract lee los renglones con confianza por palabra y el analizador valida la CURP', {
    skip: process.env.QA_OCR_REAL !== '1' && 'defina QA_OCR_REAL=1 (descarga el idioma español de internet; tarda 2–3 min)',
    timeout: 180000,
  }, async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const [ancho, alto] = [1700, 2200];
    const lienzo = createCanvas(ancho, alto);
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ancho, alto);
    ctx.fillStyle = '#000000';
    ctx.font = '44px sans-serif';
    formato().forEach((l, i) => ctx.fillText(l.texto, 90, 140 + i * 110));
    const pdf = pdfConImagen(lienzo.toBuffer('image/jpeg', 95), ancho, alto);

    // Copia sin sustituir del módulo (otra URL = otra instancia).
    const { ocrPdf } = await import(new URL('../src/services/ocrPdf.js?real', import.meta.url).href);
    const lectura = await ocrPdf(pdf, { maxPaginas: 1 });
    const lineas = lectura.paginas.flatMap((pg) => pg.lineas);
    assert.ok(lineas.length >= 10, `renglones leídos: ${lineas.length}`);
    assert.ok(lineas.every((l) => l.palabras.every((w) => Number.isInteger(w.confianza) && w.confianza >= 0 && w.confianza <= 100)));
    const { curpDigitoValido, CURP_RE } = await import('../src/services/extraccionRegistro.js');
    const curpValida = (c) => new RegExp(`^${CURP_RE.source}$`).test(c) && curpDigitoValido(c);
    const difem = analizarFormatoDifem(lineas, { curpValida });
    assert.ok(difem, 'reconoce el Formato DIFEM');
    assert.equal(difem.alumno.curp?.valor, curpSintetica('O'));
    assert.equal(difem.alumno.curp?.verificado, true);
    assert.equal(difem.cct?.valor, p.cct);
  });
});
