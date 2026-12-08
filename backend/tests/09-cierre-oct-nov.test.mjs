// CIERRE OCTUBRE / NOVIEMBRE: filtro territorial por ruta, actualización completa
// por /ficha, paginación del listado de beneficiarios en el servidor, exportación
// real a PDF y XLSX de los listados nominales, reportes por periodo (fecha_inicio /
// fecha_fin) e indicadores del Dashboard con un solo criterio (estado_registro).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  api, cerrarDb, contarActivos, curpSintetica, db, formulario, limpiarDatosDePrueba, pdfDePrueba, plantel, sha256,
} from './helpers.mjs';

const { estaCifrado } = await import('../src/utils/cifrado.js');

const RUTA_A = 'R-QA-NORTE';
const RUTA_B = 'R-QA-SUR';
const pA = plantel(9, { ruta: 'r-qa-norte' }); // se guarda en mayúsculas
const pB = plantel(10, { ruta: RUTA_B, turno: 'Matutino' });
const curpA = curpSintetica('W', '170412', 'M');
const curpB = curpSintetica('Y', '160923', 'H');
const tutorA = curpSintetica('V', '880210', 'M');
const emitidos = [];
let activosAntes;
let idA;
let idB;

const fichaA = {
  nombre: 'ALUMNA', apellido_paterno: 'RUTA', apellido_materno: 'NORTE', curp: curpA, escuela_cct: pA.cct,
  grado: '2', grupo: 'B', peso: '24.5', talla: '121', direccion: 'CALLE QA 1, CENTRO', municipio: 'SAN FELIPE DEL PROGRESO',
  tutor_nombre: 'TUTORA QA NORTE', tutor_curp: tutorA, tutor_telefono: '7121234567',
};

// Fecha local AAAA-MM-DD desplazada `dias` respecto a hoy.
function dia(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function leerXlsx(buffer) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(buffer);
  const hoja = libro.worksheets[0];
  const filas = [];
  hoja.eachRow((fila) => filas.push(fila.values.slice(1).map((v) => (v === null || v === undefined ? '' : String(v)))));
  return filas;
}

/** Exporta y valida la respuesta: 201, firma del formato, folio y SHA-256 en cabeceras. */
async function exportar(rol, ruta, cuerpo, prefijo) {
  const r = await api(rol, 'POST', ruta, cuerpo);
  assert.equal(r.status, 201, Buffer.isBuffer(r.body) ? r.body.slice(0, 200).toString() : JSON.stringify(r.body));
  const id = Number(r.headers.get('x-reporte-id'));
  emitidos.push(id);
  assert.match(r.headers.get('x-reporte-folio'), new RegExp(`^${prefijo}-\\d{4}-\\d{5}$`));
  assert.equal(r.headers.get('x-reporte-sha256'), sha256(r.body));
  assert.match(r.headers.get('content-disposition'), new RegExp(`${prefijo}-.*\\.${cuerpo.formato}`));
  if (cuerpo.formato === 'pdf') assert.equal(r.body.subarray(0, 4).toString(), '%PDF');
  else assert.deepEqual([...r.body.subarray(0, 2)], [0x50, 0x4b]);
  const [[fila]] = await db().query('SELECT folio, sha256, formato FROM reportes_emitidos WHERE id = ?', [id]);
  assert.equal(fila.folio, r.headers.get('x-reporte-folio'));
  assert.equal(fila.sha256, sha256(r.body), 'el SHA-256 registrado es el del archivo entregado');
  return r;
}

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
  for (const p of [pA, pB]) assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);
});
after(async () => {
  await limpiarDatosDePrueba({ reportes: emitidos });
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Oct S3 · Ruta de distribución en escuelas (migración, captura y edición)', () => {
  test('La columna escuelas.ruta y su índice existen (migración idempotente)', async () => {
    const [[col]] = await db().query(
      "SELECT DATA_TYPE AS tipo, IS_NULLABLE AS nulo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'escuelas' AND COLUMN_NAME = 'ruta'"
    );
    assert.deepEqual(col, { tipo: 'varchar', nulo: 'YES' });
    const [idx] = await db().query(
      "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'escuelas' AND INDEX_NAME = 'idx_escuelas_ruta'"
    );
    assert.equal(idx.length, 1);
  });

  test('Alta con ruta (normalizada a mayúsculas), edición auditada y validación de largo', async () => {
    const lista = (await api('consultor', 'GET', '/escuelas?q=15XQA')).body;
    assert.equal(lista.find((e) => e.cct === pA.cct).ruta, RUTA_A);
    const r = await api('operador', 'PUT', `/escuelas/${pB.cct}`, { ruta: 'R-QA-TEMPORAL' });
    assert.equal(r.status, 200);
    assert.equal(r.body.ruta, 'R-QA-TEMPORAL');
    assert.equal((await api('operador', 'PUT', `/escuelas/${pB.cct}`, { ruta: RUTA_B })).body.ruta, RUTA_B);
    assert.equal((await api('operador', 'PUT', `/escuelas/${pB.cct}`, { ruta: 'X'.repeat(51) })).status, 422);
    const [[ev]] = await db().query(
      "SELECT detalles FROM auditoria WHERE tabla_afectada = 'escuelas' AND registro_id = ? AND accion = 'EDICION' ORDER BY id DESC LIMIT 1",
      [pB.cct]
    );
    assert.deepEqual(JSON.parse(ev.detalles).cambios.ruta, { antes: 'R-QA-TEMPORAL', despues: RUTA_B });
  });

  test('Catálogo filtrable por ruta y por "sin ruta"', async () => {
    const porRuta = (await api('consultor', 'GET', `/escuelas?ruta=${RUTA_A}`)).body;
    assert.ok(porRuta.length >= 1 && porRuta.every((e) => e.ruta === RUTA_A));
    const sinRuta = (await api('consultor', 'GET', '/escuelas?ruta=sin_ruta')).body;
    assert.ok(sinRuta.every((e) => !e.ruta));
    assert.ok(!sinRuta.some((e) => e.cct === pA.cct || e.cct === pB.cct));
  });
});

describe('Oct S1/S3 · Alta y actualización completa por la ficha (registro-manual y /ficha)', () => {
  test('Alta con todos los campos del formato → 201 en registro_completo, tutor cifrado', async () => {
    const r = await api('operador', 'POST', '/beneficiarios/registro-manual', fichaA);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    idA = r.body.beneficiario.id;
    assert.equal(r.body.beneficiario.estado_registro, 'registro_completo');
    assert.equal(r.body.beneficiario.escuela_nombre, pA.nombre, 'el nombre del plantel sale del catálogo');
    const [[fila]] = await db().query('SELECT tutor_nombre, tutor_curp, tutor_telefono FROM beneficiarios WHERE id = ?', [idA]);
    for (const v of Object.values(fila)) assert.ok(estaCifrado(v), 'datos del tutor cifrados en reposo');

    const b = await api('operador', 'POST', '/beneficiarios/registro-manual', {
      nombre: 'ALUMNO', apellido_paterno: 'RUTA', apellido_materno: 'SUR', curp: curpB, escuela_cct: pB.cct, grado: '5', grupo: 'A',
    });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    idB = b.body.beneficiario.id;
    assert.equal(b.body.beneficiario.estado_registro, 'preregistro');
  });

  test('PUT /:id/ficha actualiza CCT, grado, grupo, peso, talla, domicilio y tutor; queda auditado', async () => {
    const r = await api('operador', 'PUT', `/beneficiarios/${idB}/ficha`, {
      nombre: 'ALUMNO', apellido_paterno: 'RUTA', apellido_materno: 'SUR', curp: curpB, escuela_cct: pB.cct,
      grado: '6', grupo: 'C', peso: '31.2', talla: '1.38', direccion: 'AV. QA 22, BARRIO SUR', municipio: 'SAN FELIPE DEL PROGRESO',
      tutor_nombre: 'TUTOR QA SUR', tutor_curp: curpSintetica('U', '850505', 'H'), tutor_telefono: '712 765 4321',
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const b = r.body.beneficiario;
    assert.equal(b.grado, '6');
    assert.equal(b.grupo, 'C');
    assert.equal(Number(b.peso), 31.2);
    assert.equal(Number(b.talla), 138, 'la talla en metros se guarda en cm');
    assert.equal(b.tutor_telefono, '7127654321');
    assert.equal(b.tutor_nombre, 'TUTOR QA SUR');
    assert.equal(b.estado_registro, 'registro_completo');
    const [[ev]] = await db().query(
      "SELECT detalles FROM auditoria WHERE tabla_afectada = 'beneficiarios' AND registro_id = ? AND accion = 'EDICION' ORDER BY id DESC LIMIT 1",
      [String(idB)]
    );
    const det = JSON.parse(ev.detalles);
    assert.equal(det.origen, 'edicion_ficha');
    assert.deepEqual(det.cambios.estado_registro, { antes: 'preregistro', despues: 'registro_completo' });
  });

  test('Vaciar un dato del formato en /ficha regresa a preregistro; ficha inválida → 422 sin cambios', async () => {
    const actual = (await api('consultor', 'GET', `/beneficiarios/${idB}`)).body;
    const r = await api('operador', 'PUT', `/beneficiarios/${idB}/ficha`, { ...actual, tutor_curp: '' });
    assert.equal(r.status, 200);
    assert.equal(r.body.beneficiario.estado_registro, 'preregistro');
    assert.equal(r.body.beneficiario.tutor_curp, null);

    const malo = await api('operador', 'PUT', `/beneficiarios/${idB}/ficha`, { ...actual, peso: '400', escuela_cct: '15XQA0096Z' });
    assert.equal(malo.status, 422);
    assert.ok(malo.body.errores.some((e) => e.startsWith('peso:')));
    assert.ok(malo.body.errores.some((e) => e.startsWith('escuela_cct:')));
    assert.equal(Number((await api('consultor', 'GET', `/beneficiarios/${idB}`)).body.peso), 31.2);
    // Se restaura el registro completo para las pruebas siguientes.
    assert.equal((await api('operador', 'PUT', `/beneficiarios/${idB}/ficha`, actual)).body.beneficiario.estado_registro, 'registro_completo');
  });

  test('Expediente Integral del alumno A → documentacion_entregada', async () => {
    const r = await api('operador', 'POST', `/beneficiarios/${idA}/documentos`, formulario({ categoria: 'formato_registro' }, pdfDePrueba(), 'expediente-qa.pdf', 'application/pdf'));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await api('consultor', 'GET', `/beneficiarios/${idA}`)).body.estado_registro, 'documentacion_entregada');
  });
});

describe('Oct S4 · Paginación y filtros del listado de beneficiarios en el servidor', () => {
  test('page/pageSize: solo la página pedida, total exacto y resumen del padrón', async () => {
    const r = await api('consultor', 'GET', '/beneficiarios?page=1&pageSize=5&estado=all');
    assert.equal(r.status, 200);
    const [[{ total, activos }]] = await db().query('SELECT COUNT(*) AS total, SUM(activo = 1) AS activos FROM beneficiarios');
    assert.equal(r.body.total, Number(total));
    assert.equal(r.body.pageSize, 5);
    assert.ok(r.body.filas.length <= 5);
    assert.equal(r.body.resumen.activos, Number(activos));
    const suma = Object.values(r.body.resumen.estados).reduce((s, n) => s + n, 0);
    assert.equal(suma, Number(total), 'los estados del resumen suman el padrón');
    if (r.body.total > 5) {
      const p2 = (await api('consultor', 'GET', '/beneficiarios?page=2&pageSize=5&estado=all')).body;
      const ids = new Set(r.body.filas.map((f) => f.id));
      assert.ok(p2.filas.every((f) => !ids.has(f.id)), 'la página 2 no repite filas de la 1');
    }
  });

  test('pageSize máximo 100 y página fuera de rango se ajusta a la última', async () => {
    const r = (await api('consultor', 'GET', '/beneficiarios?page=1&pageSize=5000')).body;
    assert.equal(r.pageSize, 100);
    const ultima = (await api('consultor', 'GET', `/beneficiarios?page=999999&pageSize=10&cct=${pA.cct}`)).body;
    assert.equal(ultima.page, 1);
    assert.equal(ultima.filas.length, 1);
  });

  test('Filtros en el servidor: CCT, grado, estado de registro, CURP completa y nombre de escuela', async () => {
    const porCct = (await api('consultor', 'GET', `/beneficiarios?page=1&cct=${pA.cct}&estado=all`)).body;
    assert.equal(porCct.total, 1);
    assert.equal(porCct.filas[0].curp, curpA, 'CURP descifrada en la página');
    assert.equal(porCct.filas[0].ruta, RUTA_A);
    assert.equal(porCct.filas[0].turno, pA.turno);
    const porGrado = (await api('consultor', 'GET', `/beneficiarios?page=1&cct=${pB.cct}&grado=6`)).body;
    assert.equal(porGrado.total, 1);
    assert.equal((await api('consultor', 'GET', `/beneficiarios?page=1&cct=${pB.cct}&grado=1`)).body.total, 0);
    const porEstado = (await api('consultor', 'GET', `/beneficiarios?page=1&q=15XQA&registro=documentacion_entregada`)).body;
    assert.deepEqual(porEstado.filas.map((f) => f.id), [idA]);
    const porCurp = (await api('consultor', 'GET', `/beneficiarios?page=1&q=${curpB}`)).body;
    assert.deepEqual(porCurp.filas.map((f) => f.id), [idB]);
    const porEscuela = (await api('consultor', 'GET', `/beneficiarios?page=1&q=${encodeURIComponent('Plantel QA Automatizado 10')}`)).body;
    assert.deepEqual(porEscuela.filas.map((f) => f.id), [idB]);
  });

  test('Sin page/pageSize conserva la respuesta anterior (arreglo)', async () => {
    const r = await api('consultor', 'GET', `/beneficiarios?q=${curpA}`);
    assert.ok(Array.isArray(r.body));
    assert.equal(r.body[0].id, idA);
  });
});

describe('Oct S3 · Búsqueda Avanzada por ruta (además de localidad y turno)', () => {
  test('Filtro por ruta, combinado con localidad y turno', async () => {
    const r = (await api('consultor', 'GET', `/beneficiarios/busqueda?ruta=${RUTA_A}&pageSize=100`)).body;
    assert.ok(r.filas.some((f) => f.id === idA));
    assert.ok(r.filas.every((f) => f.ruta === RUTA_A));
    assert.ok(!r.filas.some((f) => f.id === idB));
    const combinado = (await api('consultor', 'GET', `/beneficiarios/busqueda?ruta=${RUTA_B}&localidad=${encodeURIComponent(pB.localidad)}&turno=Matutino`)).body;
    assert.deepEqual(combinado.filas.map((f) => f.id), [idB]);
    assert.equal((await api('consultor', 'GET', `/beneficiarios/busqueda?ruta=${RUTA_B}&turno=Vespertino`)).body.total, 0);
  });

  test('"sin_ruta" excluye a los planteles con ruta y las opciones listan las rutas', async () => {
    const r = (await api('consultor', 'GET', '/beneficiarios/busqueda?ruta=sin_ruta&q=15XQA')).body;
    assert.equal(r.total, 0);
    const op = (await api('consultor', 'GET', '/beneficiarios/busqueda/opciones')).body;
    assert.ok(op.rutas.includes(RUTA_A) && op.rutas.includes(RUTA_B));
    assert.equal(typeof op.plantelesSinRuta, 'number');
  });
});

describe('Nov S2-S3 · Exportación real a PDF y Excel (.xlsx) de los listados', () => {
  test('Beneficiarios: PDF y XLSX del listado filtrado (folio LST-BEN, SHA-256)', async () => {
    await exportar('consultor', '/beneficiarios/exportar', { formato: 'pdf', cct: pA.cct, estado: 'all' }, 'LST-BEN');
    const x = await exportar('consultor', '/beneficiarios/exportar', { formato: 'xlsx', q: '15XQA' }, 'LST-BEN');
    const filas = await leerXlsx(x.body);
    assert.ok(filas.some((f) => f[0] === 'CURP' && f[1] === 'Nombre del alumno'), 'encabezados del listado');
    const a = filas.find((f) => f[0] === curpA);
    assert.ok(a, 'el alumno A está en el Excel con su CURP descifrada');
    assert.equal(a[5], RUTA_A);
    assert.equal(a[9], 'Documentación entregada');
    assert.ok(filas.some((f) => f[0] === curpB));
    assert.ok(filas.some((f) => f[0] === 'TOTAL' && f[1] === '2 alumnos'));
  });

  test('Búsqueda Avanzada: XLSX y PDF con los mismos filtros (ruta)', async () => {
    const x = await exportar('operador', '/beneficiarios/busqueda/exportar', { formato: 'xlsx', ruta: RUTA_B }, 'LST-BUS');
    const filas = await leerXlsx(x.body);
    assert.ok(filas.some((f) => f[0] === curpB && f[7] === RUTA_B));
    assert.ok(!filas.some((f) => f[0] === curpA), 'respeta el filtro por ruta');
    assert.ok(filas.some((f) => f.some((c) => c.includes(`Ruta: ${RUTA_B}`))), 'los filtros van impresos');
    await exportar('operador', '/beneficiarios/busqueda/exportar', { formato: 'pdf', ruta: RUTA_A }, 'LST-BUS');
  });

  test('Escuelas: catálogo en XLSX (con ruta) y PDF', async () => {
    const x = await exportar('consultor', '/escuelas/exportar', { formato: 'xlsx', q: '15XQA' }, 'LST-ESC');
    const filas = await leerXlsx(x.body);
    const a = filas.find((f) => f[0] === pA.cct);
    assert.ok(a);
    assert.equal(a[3], RUTA_A);
    assert.equal(a[8], '1', 'alumnos activos del plantel');
    await exportar('consultor', '/escuelas/exportar', { formato: 'pdf' }, 'LST-ESC');
  });

  test('Lista nominal por plantel (/escuelas/:cct/alumnos) en XLSX y PDF', async () => {
    const x = await exportar('consultor', `/escuelas/${pA.cct}/alumnos/exportar`, { formato: 'xlsx' }, 'LST-ALU');
    const filas = await leerXlsx(x.body);
    const a = filas.find((f) => f[1] === curpA);
    assert.ok(a);
    assert.equal(a[6], 'Entregado');
    assert.ok(filas.some((f) => f.some((c) => c.includes(`Plantel ${pA.cct}`))));
    await exportar('consultor', `/escuelas/${pB.cct}/alumnos/exportar`, { formato: 'pdf' }, 'LST-ALU');
  });

  test('Errores: formato inválido → 400, plantel inexistente → 404, sin sesión → 401', async () => {
    assert.equal((await api('consultor', 'POST', '/beneficiarios/exportar', { formato: 'csv' })).status, 400);
    assert.equal((await api('consultor', 'POST', '/escuelas/15XQA0095Z/alumnos/exportar', { formato: 'pdf' })).status, 404);
    assert.equal((await api(null, 'POST', '/escuelas/exportar', { formato: 'pdf' })).status, 401);
  });

  test('Las exportaciones quedan en el histórico de reportes y en la auditoría', async () => {
    const r = (await api('consultor', 'GET', '/reportes/emitidos?pageSize=50')).body;
    const lst = r.filas.filter((f) => emitidos.includes(f.id));
    assert.equal(lst.length, emitidos.length);
    assert.ok(lst.some((f) => f.titulo === 'Padrón Nominal de Beneficiarios'));
    const porTipo = (await api('consultor', 'GET', '/reportes/emitidos?tipo=listado_alumnos_plantel&pageSize=50')).body;
    assert.ok(porTipo.filas.length >= 2 && porTipo.filas.every((f) => f.tipo === 'listado_alumnos_plantel'));
    const [eventos] = await db().query(
      "SELECT registro_id FROM auditoria WHERE tabla_afectada = 'reportes_emitidos' AND registro_id IN (?)",
      [emitidos.map(String)]
    );
    assert.equal(eventos.length, emitidos.length);
    // Se vuelven a descargar íntegros desde el histórico.
    const d = await api('consultor', 'GET', `/reportes/emitidos/${emitidos[0]}/archivo`);
    assert.equal(d.status, 200);
  });
});

describe('Nov S3 · Reportes por ciclo escolar y por periodo (fecha_inicio / fecha_fin)', () => {
  test('Catálogo con los reportes de ruta y de actividad; marca los que aceptan periodo', async () => {
    const r = (await api('consultor', 'GET', '/reportes')).body;
    const refs = r.reportes.map((x) => x.ref);
    assert.ok(refs.includes('REP-RUT-06') && refs.includes('REP-ACT-07'));
    assert.ok(r.reportes.find((x) => x.tipo === 'actividad').porPeriodo);
    assert.equal(r.periodo, null);
  });

  test('Concentrado por ruta cuadra con los alumnos activos', async () => {
    const d = (await api('consultor', 'GET', '/reportes/rutas/datos')).body;
    const i = d.columnas.findIndex((c) => c.titulo === 'Alumnos');
    assert.equal(d.totales[i], await contarActivos());
    assert.equal(d.filas.find((f) => f[0] === RUTA_A)[i], 1);
  });

  test('Actividad del periodo: las altas y el expediente de hoy aparecen; un periodo antiguo no', async () => {
    const hoy = (await api('consultor', 'GET', `/reportes/actividad/datos?fecha_inicio=${dia(-1)}&fecha_fin=${dia(1)}`)).body;
    assert.deepEqual(hoy.periodo, { inicio: dia(-1), fin: dia(1) });
    const a = hoy.filas.find((f) => f[0] === pA.cct);
    assert.ok(a, 'el plantel con actividad aparece');
    assert.equal(a[5], 1, 'altas');
    assert.equal(a[6], 1, 'expedientes');
    const viejo = (await api('consultor', 'GET', '/reportes/actividad/datos?fecha_inicio=2001-01-01&fecha_fin=2001-01-31')).body;
    assert.ok(!viejo.filas.some((f) => f[0] === pA.cct));
  });

  test('Periodo en el padrón: acota el expediente entregado; la matrícula no cambia', async () => {
    const col = (d, t) => d.columnas.findIndex((c) => c.titulo === t);
    const ciclo = (await api('consultor', 'GET', '/reportes/padron/datos')).body;
    const periodo = (await api('consultor', 'GET', `/reportes/padron/datos?fecha_inicio=${dia(-1)}&fecha_fin=${dia(1)}`)).body;
    const antiguo = (await api('consultor', 'GET', '/reportes/padron/datos?fecha_inicio=2001-01-01&fecha_fin=2001-01-02')).body;
    assert.equal(periodo.totales[col(periodo, 'Alumnos')], ciclo.totales[col(ciclo, 'Alumnos')]);
    assert.equal(antiguo.totales[col(antiguo, 'Con expediente')], 0);
    assert.equal(periodo.filas.find((f) => f[0] === pA.cct)[col(periodo, 'Con expediente')], 1);
    assert.ok(periodo.notas.some((n) => n.includes('entregado del')));
  });

  test('Periodo inválido → 400; solo una fecha se completa con el ciclo', async () => {
    for (const q of ['fecha_inicio=2026-13-01', 'fecha_inicio=2026-02-30', `fecha_inicio=${dia(1)}&fecha_fin=${dia(-1)}`]) {
      assert.equal((await api('consultor', 'GET', `/reportes/padron/datos?${q}`)).status, 400, q);
    }
    const r = (await api('consultor', 'GET', `/reportes/turnos/datos?fecha_inicio=${dia(-3)}`)).body;
    assert.equal(r.periodo.inicio, dia(-3));
    assert.match(r.periodo.fin, /^\d{4}-07-31$/);
  });

  test('Emisión con periodo: queda registrado e impreso; descarga íntegra', async () => {
    const r = await api('operador', 'POST', '/reportes/actividad', { formato: 'xlsx', fecha_inicio: dia(-1), fecha_fin: dia(1) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    emitidos.push(r.body.id);
    assert.equal(r.body.fecha_inicio, dia(-1));
    assert.equal(r.body.fecha_fin, dia(1));
    const d = await api('consultor', 'GET', `/reportes/emitidos/${r.body.id}/archivo`);
    const filas = await leerXlsx(d.body);
    assert.ok(filas.some((f) => f[0].includes('Periodo del')));
    assert.ok(filas.some((f) => f[0] === pA.cct));
  });
});

describe('Nov S4 · Indicadores del Dashboard con un solo criterio (estado_registro)', () => {
  test('Pendientes = preregistro + registro completo; total = suma de los tres estados activos', async () => {
    const d = (await api('consultor', 'GET', '/dashboard/stats')).body;
    const e = d.estadosRegistro;
    assert.equal(d.expedientesPendientes, e.preregistro + e.registro_completo);
    assert.equal(d.totalBeneficiarios, e.preregistro + e.registro_completo + e.documentacion_entregada);
    const [[{ pendientes }]] = await db().query(
      "SELECT COUNT(*) AS pendientes FROM beneficiarios WHERE activo = 1 AND estado_registro <> 'documentacion_entregada'"
    );
    assert.equal(d.expedientesPendientes, Number(pendientes));
    assert.equal(d.coberturaDocumental, Math.round((e.documentacion_entregada / d.totalBeneficiarios) * 10000) / 100);
    assert.ok(d.criterioPendientes);
  });

  test('El mismo criterio en Beneficiarios (resumen paginado) y en el Dashboard', async () => {
    const d = (await api('consultor', 'GET', '/dashboard/stats')).body;
    const r = (await api('consultor', 'GET', '/beneficiarios?page=1&pageSize=1&estado=all')).body.resumen;
    assert.deepEqual(r.estados, d.estadosRegistro);
    assert.equal(r.activos, d.totalBeneficiarios);
  });
});
