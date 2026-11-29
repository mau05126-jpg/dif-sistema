// OCTUBRE: beneficiarios (alta, consulta, edición y baja), datos de tutor, grado,
// peso, talla y CURP cifrada, validaciones, estados de registro, búsqueda y filtros,
// y padrón por escuela.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, cerrarDb, contarActivos, curpSintetica, db, formulario, limpiarDatosDePrueba, pdfDePrueba, plantel,
} from './helpers.mjs';

const { estaCifrado, hashBusqueda } = await import('../src/utils/cifrado.js');

const p = plantel(2);
const curp = curpSintetica('A');
const curpTutor = curpSintetica('B', '900101', 'M');
let activosAntes;
let id;

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
  assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);
});
after(async () => {
  await limpiarDatosDePrueba();
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Sem. 1 · Módulo de beneficiarios y datos del alumno', () => {
  test('Alta con datos mínimos del padrón → 201 en preregistro', async () => {
    const r = await api('operador', 'POST', '/beneficiarios', {
      nombre: 'ALUMNO', apellido_paterno: 'PRUEBA', apellido_materno: 'QA',
      curp, escuela_cct: p.cct, escuela_nombre: p.nombre, grado: '3', grupo: 'A',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    id = r.body.id;
    assert.equal(r.body.estado_registro, 'preregistro');
    assert.equal(r.body.curp, curp, 'la API devuelve la CURP descifrada');
  });

  test('Validación: nombre requerido, CURP mal formada o con dígito incorrecto, CCT inexistente → 422', async () => {
    const sinApellido = await api('operador', 'POST', '/beneficiarios', { nombre: 'X' });
    assert.equal(sinApellido.status, 422);
    assert.deepEqual(sinApellido.body.errores, ['apellido_paterno: requerido']);
    const base = { nombre: 'A', apellido_paterno: 'B', escuela_cct: p.cct };
    assert.equal((await api('operador', 'POST', '/beneficiarios', { ...base, curp: 'CURPCORTA' })).status, 422);
    const digitoMal = curpSintetica('C').slice(0, 17) + ((Number(curpSintetica('C')[17]) + 1) % 10);
    const r = await api('operador', 'POST', '/beneficiarios', { ...base, curp: digitoMal });
    assert.equal(r.status, 422);
    assert.match(r.body.error, /dígito verificador/);
    assert.equal((await api('operador', 'POST', '/beneficiarios', { ...base, curp: curpSintetica('D'), escuela_cct: '15XQA0097Z' })).status, 422);
    assert.equal((await api('operador', 'POST', '/beneficiarios', { ...base, curp: curpSintetica('E'), tutor_curp: curpSintetica('E') })).status, 422);
  });

  test('Validación de datos y ficha: 422 con detalle (antes respondía 500) y sin guardar nada', async () => {
    const [[{ n: antes }]] = await db().query('SELECT COUNT(*) AS n FROM beneficiarios');
    const base = { nombre: 'A', apellido_paterno: 'B', escuela_cct: p.cct };
    const casos = [
      [{ peso: 'abc' }, /^peso: debe estar entre 8 y 150 kg$/],
      [{ peso: '99999' }, /^peso:/],
      [{ peso: '-3' }, /^peso:/],
      [{ talla: '400' }, /^talla:/],
      [{ fecha_nacimiento: '2020-13-45' }, /^fecha_nacimiento:/],
      [{ fecha_nacimiento: '2020-02-31' }, /^fecha_nacimiento:/],
      [{ fecha_nacimiento: '2999-01-01' }, /^fecha_nacimiento:/],
      [{ grado: '9' }, /^grado:/],
      [{ genero: 'Z' }, /^genero:/],
      [{ tutor_telefono: '123' }, /^tutor_telefono:/],
      [{ municipio: 'Ciudad Inventada QA' }, /^municipio:/],
      [{ direccion: 'X'.repeat(300) }, /^direccion: máximo 255/],
    ];
    for (const [extra, esperado] of casos) {
      const r = await api('operador', 'POST', '/beneficiarios', { ...base, ...extra });
      assert.equal(r.status, 422, JSON.stringify(extra));
      assert.ok(r.body.errores.some((e) => esperado.test(e)), `${JSON.stringify(extra)} → ${JSON.stringify(r.body.errores)}`);
    }
    const [[{ n: despues }]] = await db().query('SELECT COUNT(*) AS n FROM beneficiarios');
    assert.equal(despues, antes);
  });

  test('CURP duplicada → 409', async () => {
    assert.equal((await api('operador', 'POST', '/beneficiarios', { nombre: 'OTRO', apellido_paterno: 'QA', curp, escuela_cct: p.cct })).status, 409);
  });

  test('CURP y datos del tutor cifrados en reposo (AES-256) con índice curp_hash', async () => {
    await api('operador', 'PUT', `/beneficiarios/${id}`, { tutor_nombre: 'TUTOR QA', tutor_curp: curpTutor });
    const [[fila]] = await db().query('SELECT curp, curp_hash, tutor_nombre, tutor_curp FROM beneficiarios WHERE id = ?', [id]);
    assert.ok(estaCifrado(fila.curp) && !fila.curp.includes(curp));
    assert.ok(estaCifrado(fila.tutor_curp) && estaCifrado(fila.tutor_nombre));
    assert.equal(fila.curp_hash, hashBusqueda(curp));
  });

  test('Búsqueda por CURP completa usa el hash (listado y Búsqueda Avanzada)', async () => {
    const lista = (await api('consultor', 'GET', `/beneficiarios?q=${curp}`)).body;
    assert.deepEqual(lista.map((b) => b.id), [id]);
    const avanzada = (await api('consultor', 'GET', `/beneficiarios/busqueda?q=${curp}`)).body;
    assert.equal(avanzada.total, 1);
  });
});

describe('Sem. 2 · Estados de registro calculados automáticamente', () => {
  test('Faltan peso, talla y domicilio → sigue en preregistro', async () => {
    const r = await api('consultor', 'GET', `/beneficiarios/${id}`);
    assert.equal(r.body.estado_registro, 'preregistro');
    assert.deepEqual([...r.body.faltantes_registro].sort(), ['Domicilio', 'Peso', 'Talla']);
  });

  test('Con todos los datos del formato → registro_completo', async () => {
    const r = await api('operador', 'PUT', `/beneficiarios/${id}`, { peso: '28.5', talla: '1.31', direccion: 'CALLE QA 1' });
    assert.equal(r.status, 200);
    assert.equal(r.body.estado_registro, 'registro_completo');
    assert.equal(Number(r.body.talla), 131, 'la talla en metros se guarda en cm, como en la ficha');
  });

  test('Con Expediente Integral del ciclo vigente → documentacion_entregada', async () => {
    const f = formulario({ categoria: 'formato_registro' }, pdfDePrueba(), 'expediente-qa.pdf', 'application/pdf');
    const r = await api('operador', 'POST', `/beneficiarios/${id}/documentos`, f);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await api('consultor', 'GET', `/beneficiarios/${id}`)).body.estado_registro, 'documentacion_entregada');
  });

  test('Actualización inválida se rechaza (422) sin modificar el registro', async () => {
    const r = await api('operador', 'PUT', `/beneficiarios/${id}`, { curp: 'XXQA000000HMCQZXA0' });
    assert.equal(r.status, 422);
    for (const cuerpo of [{ peso: 'mucho' }, { fecha_nacimiento: '2020-02-30' }, { nombre: '' }, { talla: '10' }]) {
      const e = await api('operador', 'PUT', `/beneficiarios/${id}`, cuerpo);
      assert.equal(e.status, 422, JSON.stringify(cuerpo));
    }
    const [[fila]] = await db().query('SELECT curp_hash, peso, talla, nombre FROM beneficiarios WHERE id = ?', [id]);
    assert.equal(fila.curp_hash, hashBusqueda(curp));
    assert.deepEqual([Number(fila.peso), Number(fila.talla), fila.nombre], [28.5, 131, 'ALUMNO']);
  });
});

describe('Sem. 2-3 · Búsqueda por CCT y nombre de escuela; filtros por localidad, turno y estado', () => {
  test('Filtro por CCT', async () => {
    const r = await api('consultor', 'GET', `/beneficiarios/busqueda?cct=${p.cct}`);
    assert.equal(r.body.total, 1);
    assert.equal(r.body.filas[0].id, id);
  });

  test('Búsqueda por nombre de escuela', async () => {
    const lista = (await api('consultor', 'GET', `/beneficiarios?q=${encodeURIComponent('Plantel QA Automatizado 2')}`)).body;
    assert.ok(lista.some((b) => b.id === id));
  });

  test('Filtros combinados por localidad, turno y estado de registro', async () => {
    const q = `localidad=${encodeURIComponent(p.localidad)}&turno=${p.turno}&registro=documentacion_entregada`;
    assert.equal((await api('consultor', 'GET', `/beneficiarios/busqueda?${q}`)).body.total, 1);
    const otroEstado = `localidad=${encodeURIComponent(p.localidad)}&registro=preregistro`;
    assert.equal((await api('consultor', 'GET', `/beneficiarios/busqueda?${otroEstado}`)).body.total, 0);
    const otroTurno = `localidad=${encodeURIComponent(p.localidad)}&turno=Matutino`;
    assert.equal((await api('consultor', 'GET', `/beneficiarios/busqueda?${otroTurno}`)).body.total, 0);
  });

  test('Filtros sobre el padrón real: turnos suman el total de activos', async () => {
    const opciones = (await api('consultor', 'GET', '/beneficiarios/busqueda/opciones')).body;
    assert.ok(opciones.turnos.length >= 1 && opciones.localidades.length >= 1);
    let suma = 0;
    for (const t of opciones.turnos) suma += (await api('consultor', 'GET', `/beneficiarios/busqueda?turno=${encodeURIComponent(t)}&pageSize=1`)).body.total;
    assert.equal(suma, await contarActivos());
  });
});

describe('Sem. 4 · Padrón de beneficiarios por escuela', () => {
  test('Padrón del plantel de prueba con expediente', async () => {
    const r = await api('consultor', 'GET', `/escuelas/${p.cct}/alumnos`);
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 1);
    assert.equal(r.body.conExpediente, 1);
  });

  test('Padrón de un plantel real coincide con su conteo de activos', async () => {
    const real = (await api('consultor', 'GET', '/escuelas')).body.find((e) => e.beneficiarios_activos > 0);
    const r = await api('consultor', 'GET', `/escuelas/${real.cct}/alumnos`);
    assert.equal(r.body.total, real.beneficiarios_activos);
  });
});

describe('Baja lógica del beneficiario', () => {
  test('DELETE → 204, pasa a baja y sale del listado de activos', async () => {
    assert.equal((await api('operador', 'DELETE', `/beneficiarios/${id}`)).status, 204);
    const r = await api('consultor', 'GET', `/beneficiarios/${id}`);
    assert.equal(r.body.activo, 0);
    assert.equal(r.body.estado_registro, 'baja');
    assert.equal((await api('consultor', 'GET', `/beneficiarios/busqueda?cct=${p.cct}`)).body.total, 0);
  });

  test('Auditoría: alta, ediciones y baja del alumno de prueba', async () => {
    const [eventos] = await db().query(
      "SELECT DISTINCT accion FROM auditoria WHERE tabla_afectada = 'beneficiarios' AND registro_id = ?",
      [String(id)]
    );
    for (const a of ['ALTA', 'EDICION', 'BAJA']) assert.ok(eventos.some((e) => e.accion === a), `falta ${a}`);
  });

  test('Plantel con alumnos (aunque estén de baja) no se puede eliminar → 409', async () => {
    assert.equal((await api('admin', 'DELETE', `/escuelas/${p.cct}`)).status, 409);
  });
});
