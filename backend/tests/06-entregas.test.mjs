// CARGA DE ENTREGAS DEL PADRÓN (vista previa + aplicar). Genera dos libros sintéticos
// con la misma estructura que "Formatos de Entrega" del DIFEM (hojas Menores, Escuelas
// con títulos y aviso de privacidad combinado, Entregas oculta, Recibo derivada) y
// comprueba que una segunda entrega NO pierde lo capturado en el sistema.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  api, cerrarDb, contarActivos, curpSintetica, db, digitoCurp, formulario, limpiarDatosDePrueba, PREFIJO_CCT,
} from './helpers.mjs';

const CCT = `${PREFIJO_CCT}0006Z`;
const ESCUELA = 'PRIMARIA QA ENTREGAS';
const LOCALIDAD = 'LOCALIDAD QA ENTREGAS';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const curp = (l) => curpSintetica(l, '180315', 'H'); // nacido 15/03/2018, hombre
const baseA = curp('A').slice(0, 16);
const curpCorregidaA = `${baseA}B${digitoCurp(`${baseA}B`)}`; // misma base que A, otra homoclave

const alumno = (l, extra = {}) => ({ l, nombres: `ALUMNO ${l}`, ap1: 'PRUEBA', ap2: 'ENTREGA', grado: 2, grupo: 'A', curp: curp(l), fecha: '15/03/2018', sexo: 'H', ...extra });

async function libro({ folio, mes, alumnos }) {
  const wb = new ExcelJS.Workbook();
  const ent = wb.addWorksheet('Entregas', { state: 'hidden' });
  ent.addRow(['ENTREGA', 'AÑO', 'LUNES']);
  ent.addRow([`Folio: ${folio}`, 26, 4]);
  ent.addRow([mes]);

  const men = wb.addWorksheet('Menores');
  men.addRow(['Inegi', 'Municipio', 'Localidad', 'Nombre de la Escuela', 'C.C.T', 'Grado', 'Grupo', 'primer_ap', 'segundo_ap', 'nombres', 'fecha_nacimiento', 'Sexo', 'curp']);
  for (const a of alumnos) {
    const r = men.addRow([74, 'SAN FELIPE DEL PROGRESO', LOCALIDAD, ESCUELA, CCT, a.grado, a.grupo, a.ap1, a.ap2, a.nombres, a.fecha, a.sexo, a.curp]);
    r.getCell(14).value = { formula: 'IF(E2=E1,0,1)', result: 0 }; // columna auxiliar sin encabezado
  }
  for (let i = 0; i < 5; i += 1) men.addRow([]).getCell(15).value = { formula: 'MID(E2,4,7)', result: '' }; // filas solo con fórmulas

  const esc = wb.addWorksheet('Escuelas');
  esc.addRow(['SISTEMA PARA EL DESARROLLO INTEGRAL DE LA FAMILIA']);
  esc.mergeCells('A1:H1');
  for (let i = 0; i < 8; i += 1) esc.addRow([]);
  esc.addRow(['Localidad', 'Nombre de Escuela', 'Tip. Escuela', 'Turno', 'C.C.T', 'Estancia', 'Marginación 2020', 'No. Beneficiarios', null, 'Folio', 'Link']);
  esc.addRow([LOCALIDAD, ESCUELA, 'PRIMARIA', 'Vespertino', CCT, 'ESTATAL', 'Medio', alumnos.length, 1, 1, 'https://docs.google.com/x']);
  esc.addRow([]);
  const aviso = 'Los datos personales recabados sean protegidos, incorporados y tratados en la base de datos correspondientes al Programa…';
  const filaAviso = esc.rowCount + 1;
  for (let i = 0; i < 4; i += 1) esc.addRow(Array(8).fill(aviso));
  esc.mergeCells(`A${filaAviso}:H${filaAviso + 3}`);

  wb.addWorksheet('Recibo').addRow(['C.C.T.', CCT, '=formato de impresión']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const analizar = async (buffer, rol = 'admin', nombre = 'entrega-qa.xlsx') =>
  api(rol, 'POST', '/admin/entregas/analisis', formulario({}, buffer, nombre, XLSX));
const idDe = async (curpAlumno) => {
  const { hashBusqueda } = await import('../src/utils/cifrado.js');
  const [[fila]] = await db().query('SELECT id FROM beneficiarios WHERE curp_hash = ?', [hashBusqueda(curpAlumno)]);
  return fila?.id;
};

let activosReales;
before(async () => {
  await limpiarDatosDePrueba();
  activosReales = await contarActivos();
});
after(async () => {
  await limpiarDatosDePrueba();
  assert.equal(await contarActivos(), activosReales, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Acceso y archivo', () => {
  test('Solo Administrador (Operador y Consultor → 403)', async () => {
    const xls = await libro({ folio: '9a. Entrega', mes: 'Noviembre', alumnos: [alumno('A')] });
    assert.equal((await analizar(xls, 'operador')).status, 403);
    assert.equal((await analizar(xls, 'consultor')).status, 403);
    assert.equal((await api('operador', 'GET', '/admin/entregas')).status, 403);
  });
  test('Sin archivo Excel → 400; libro sin la hoja Menores → 422', async () => {
    assert.equal((await analizar(Buffer.from('hola'), 'admin', 'notas.txt')).status, 400);
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Otra').addRow(['x']);
    assert.equal((await analizar(Buffer.from(await wb.xlsx.writeBuffer()))).status, 422);
  });
});

describe('Primera entrega: alta de plantel y alumnos', () => {
  let plan;
  test('La vista previa no escribe nada y lee la entrega de la hoja oculta', async () => {
    const [[{ n: antes }]] = await db().query('SELECT COUNT(*) AS n FROM beneficiarios');
    const r = await analizar(await libro({ folio: '9a. Entrega', mes: 'Noviembre', alumnos: [alumno('A'), alumno('B'), alumno('C')] }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    plan = r.body;
    assert.deepEqual(plan.entrega, { folio: '9a. Entrega', numero: 9, mes: 'Noviembre' });
    assert.equal(plan.resumen.nuevos, 3);
    assert.equal(plan.resumen.escuelasNuevas, 1);
    assert.equal(plan.resumen.rechazados, 0, 'aviso de privacidad, títulos y filas auxiliares no son errores');
    assert.equal(plan.detalle.nuevos.filas[0].curp.includes('••'), true, 'la CURP se muestra enmascarada');
    const [[{ n: despues }]] = await db().query('SELECT COUNT(*) AS n FROM beneficiarios');
    assert.equal(despues, antes);
  });

  test('Aplicar → plantel y 3 alumnos en preregistro, auditados', async () => {
    const [[{ ultimo }]] = await db().query('SELECT MAX(id) AS ultimo FROM auditoria');
    const r = await api('admin', 'POST', `/admin/entregas/analisis/${plan.id}/aplicar`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.nuevos, 3);
    const [[e]] = await db().query('SELECT sostenimiento, turno FROM escuelas WHERE cct = ?', [CCT]);
    assert.deepEqual(e, { sostenimiento: 'Estatal', turno: 'Vespertino' }, 'catálogo normalizado (ESTATAL → Estatal)');
    const [filas] = await db().query('SELECT estado_registro, direccion FROM beneficiarios WHERE escuela_cct = ?', [CCT]);
    assert.equal(filas.length, 3);
    assert.ok(filas.every((f) => f.estado_registro === 'preregistro' && f.direccion === LOCALIDAD));
    const [[ev]] = await db().query("SELECT COUNT(*) AS n FROM auditoria WHERE id > ? AND accion = 'ALTA' AND JSON_EXTRACT(detalles, '$.origen') = 'carga_entrega' AND JSON_EXTRACT(detalles, '$.entrega') = '9a. Entrega · Noviembre'", [ultimo]);
    assert.equal(Number(ev.n), 4, '1 plantel + 3 alumnos');
  });

  test('El análisis ya no existe después de aplicarse (404)', async () => {
    assert.equal((await api('admin', 'POST', `/admin/entregas/analisis/${plan.id}/aplicar`)).status, 404);
  });
});

describe('Segunda entrega: no se pierde lo capturado', () => {
  let idA, idB, idC, plan, antesB, xls2;

  test('Captura manual en el sistema (domicilio, tutor, somatometría y corrección de nombre)', async () => {
    idA = await idDe(curp('A'));
    idB = await idDe(curp('B'));
    idC = await idDe(curp('C'));
    const r = await api('operador', 'PUT', `/beneficiarios/${idA}`, {
      nombre: 'ALUMNO A CORREGIDO', direccion: 'CALLE CAPTURADA 10, BARRIO QA', tutor_nombre: 'TUTOR QA', peso: '21.5', talla: '112',
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    [[antesB]] = await db().query('SELECT curp, actualizado_en FROM beneficiarios WHERE id = ?', [idB]);
  });

  test('Vista previa: nuevos, sin cambios, cambio de padrón, revisión, CURP corregida, ausentes y rechazados', async () => {
    xls2 = await libro({
      folio: '10a. Entrega', mes: 'Diciembre',
      alumnos: [
        alumno('A', { grado: 3 }), // cambio de padrón + su nombre original del Excel (difiere de la corrección)
        alumno('B'), // sin cambios
        alumno('B'), // repetida → rechazada
        alumno('D', { fecha: new Date(Date.UTC(2018, 2, 15)) }), // nueva, con fecha como fecha de Excel
        alumno('E', { curp: `${curp('E').slice(0, 17)}${(Number(curp('E')[17]) + 1) % 10}` }), // dígito incorrecto → rechazada
        alumno('F', { curp: curpCorregidaA }), // misma base que A → revisión de CURP, no alta
        alumno('G', { fecha: '16/03/2018' }), // fecha distinta de la CURP → rechazada
        // C no viene → ausente
      ],
    });
    const r = await analizar(xls2);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    plan = r.body;
    const s = plan.resumen;
    assert.equal(s.nuevos, 1, 'solo D');
    assert.equal(s.sinCambios, 1, 'B');
    assert.equal(s.actualizar, 1, 'A');
    assert.deepEqual(Object.keys(plan.detalle.actualizar.filas[0].cambios), ['grado'], 'a A solo se le cambia el grado');
    assert.ok(plan.detalle.revision.filas.some((x) => x.id === idA && x.campo === 'nombre' && x.actual === 'ALUMNO A CORREGIDO'));
    assert.equal(s.curpCorregida, 1);
    assert.equal(plan.detalle.curpCorregida.filas[0].coincideCon[0].id, idA);
    assert.equal(s.rechazados, 3);
    const motivos = plan.detalle.rechazados.filas.map((x) => x.motivo).join(' | ');
    assert.match(motivos, /repetida/);
    assert.match(motivos, /dígito verificador/);
    assert.match(motivos, /fecha de nacimiento no coincide/);
    assert.equal(s.ausentes, (await contarActivos()) - 2, 'todos los activos que no vienen (C y el padrón real) solo se listan');
  });

  test('Si la base cambia entre el análisis y la aplicación → 409', async () => {
    const otro = (await analizar(xls2)).body;
    assert.equal((await api('operador', 'PUT', `/beneficiarios/${idC}`, { grupo: 'B' })).status, 200);
    const r = await api('admin', 'POST', `/admin/entregas/analisis/${otro.id}/aplicar`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /analizar/);
    // el plan anterior también quedó desfasado: se vuelve a analizar
    plan = (await analizar(xls2)).body;
  });

  test('Aplicar: solo cambia el grado de A y entra D; todo lo demás se conserva', async () => {
    const r = await api('admin', 'POST', `/admin/entregas/analisis/${plan.id}/aplicar`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.nuevos, r.body.actualizados], [1, 1]);

    const [[a]] = await db().query('SELECT nombre, direccion, tutor_nombre, peso, talla, grado, activo FROM beneficiarios WHERE id = ?', [idA]);
    assert.equal(a.grado, '3');
    assert.equal(a.nombre, 'ALUMNO A CORREGIDO', 'la corrección manual no se sobrescribe');
    assert.equal(a.direccion, 'CALLE CAPTURADA 10, BARRIO QA', 'la localidad no pisa el domicilio');
    assert.ok(a.tutor_nombre, 'tutor conservado');
    assert.deepEqual([Number(a.peso), Number(a.talla)], [21.5, 112]);

    const [[b]] = await db().query('SELECT curp, actualizado_en FROM beneficiarios WHERE id = ?', [idB]);
    assert.equal(b.curp, antesB.curp, 'la CURP de B no se volvió a cifrar');
    assert.equal(b.actualizado_en, antesB.actualizado_en, 'B sin cambios: actualizado_en no se mueve');

    const [[c]] = await db().query('SELECT activo FROM beneficiarios WHERE id = ?', [idC]);
    assert.equal(c.activo, 1, 'C no vino en la entrega y sigue activo');
    assert.ok(await idDe(curp('D')), 'D dado de alta');
    assert.equal(await idDe(curpCorregidaA), undefined, 'la CURP corregida de A no se dio de alta');
  });

  test('Auditoría: edición de A con antes/después y evento CARGA con el SHA-256 del archivo', async () => {
    const [[ed]] = await db().query(
      "SELECT detalles FROM auditoria WHERE tabla_afectada = 'beneficiarios' AND registro_id = ? AND accion = 'EDICION' AND JSON_EXTRACT(detalles, '$.origen') = 'carga_entrega' ORDER BY id DESC LIMIT 1",
      [String(idA)]
    );
    const detalles = typeof ed.detalles === 'string' ? JSON.parse(ed.detalles) : ed.detalles; // columna TEXT con JSON
    assert.deepEqual(detalles.cambios, { grado: { antes: '2', despues: '3' } });
    const hist = await api('admin', 'GET', '/admin/entregas?pruebas=1');
    const ultima = hist.body[0];
    const visibles = (await api('admin', 'GET', '/admin/entregas')).body;
    assert.ok(!visibles.some((c) => c.id === ultima.id), 'las cargas de la suite no aparecen en el historial de la pantalla');
    assert.equal(ultima.entrega, '10a. Entrega · Diciembre');
    assert.match(ultima.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual([ultima.nuevos, ultima.actualizados], [1, 1]);
    assert.equal((await api('admin', 'GET', '/auditoria/verificar')).body.integra, true);
  });

  test('Volver a analizar el mismo archivo: avisa que ya se aplicó y no hay nada que aplicar', async () => {
    const r = (await analizar(xls2)).body;
    assert.ok(r.yaAplicado, 'detecta el mismo SHA-256');
    assert.equal(r.resumen.nuevos + r.resumen.actualizar + r.resumen.escuelasNuevas + r.resumen.escuelasActualizar, 0);
    assert.ok(r.resumen.revision >= 1, 'la diferencia de nombre sigue pendiente de revisión');
    await api('admin', 'DELETE', `/admin/entregas/analisis/${r.id}`);
    assert.equal((await api('admin', 'GET', `/admin/entregas/analisis/${r.id}`)).status, 404);
  });
});
