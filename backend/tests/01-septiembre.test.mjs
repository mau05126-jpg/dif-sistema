// SEPTIEMBRE: entorno y base de datos, autenticación, control de acceso por rol y
// módulo de escuelas (alta, consulta, edición y eliminación protegida).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { API, api, cerrarDb, contarActivos, db, fetchQA, limpiarDatosDePrueba, plantel, token } from './helpers.mjs';

let activosAntes;
before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
});
after(async () => {
  await limpiarDatosDePrueba();
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Sem. 3 · Entorno y conexión a MySQL', () => {
  test('MySQL responde y tiene las 9 tablas del esquema', async () => {
    const [tablas] = await db().query('SHOW TABLES');
    const nombres = tablas.map((t) => Object.values(t)[0]);
    for (const t of ['auditoria', 'auditoria_cadena', 'beneficiarios', 'casos', 'documentos', 'escuelas', 'notas_caso', 'reportes_emitidos', 'usuarios']) {
      assert.ok(nombres.includes(t), `falta la tabla ${t}`);
    }
  });

  test('Integridad referencial: alumnos → escuela con RESTRICT y documentos ligados', async () => {
    const [fks] = await db().query(
      `SELECT CONSTRAINT_NAME AS n, DELETE_RULE AS regla FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE()`
    );
    const regla = Object.fromEntries(fks.map((f) => [f.n, f.regla]));
    assert.equal(regla.fk_beneficiarios_escuela, 'RESTRICT');
    assert.ok(regla.fk_documentos_beneficiario && regla.fk_documentos_escuela);
  });

  test('La API está arriba y exige autenticación', async () => {
    assert.equal((await api(null, 'GET', '/escuelas')).status, 401);
  });
});

describe('Sem. 4 · Autenticación y sesiones', () => {
  test('Login correcto entrega un JWT con el rol y versión de sesión', async () => {
    const t = await token('admin');
    const partes = t.split('.');
    assert.equal(partes.length, 3);
    const payload = JSON.parse(Buffer.from(partes[1], 'base64url').toString());
    assert.equal(payload.rol, 'admin');
    assert.ok('sv' in payload && payload.exp > payload.iat);
    const me = await api('admin', 'GET', '/auth/me');
    assert.equal(me.status, 200);
  });

  test('Contraseña incorrecta → 401 y token alterado → 401', async () => {
    const r = await fetchQA(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@dif.local', password: 'contraseña-incorrecta-qa' }),
    });
    assert.equal(r.status, 401);
    const t = await token('admin');
    const alterado = `${t.slice(0, -4)}AAAA`;
    const r2 = await fetchQA(`${API}/auth/me`, { headers: { Authorization: `Bearer ${alterado}` } });
    assert.equal(r2.status, 401);
  });

  test('Las contraseñas se guardan con bcrypt, nunca en claro', async () => {
    const [[{ total, bcrypt }]] = await db().query(
      "SELECT COUNT(*) AS total, SUM(password_hash LIKE '$2%') AS bcrypt FROM usuarios"
    );
    assert.ok(Number(total) >= 3);
    assert.equal(Number(bcrypt), Number(total));
  });
});

describe('Sem. 4 · Control de acceso por rol (Admin, Operador, Consultor)', () => {
  const casos = [
    ['consultor', 'POST', '/escuelas', 403],
    ['consultor', 'POST', '/beneficiarios', 403],
    ['consultor', 'DELETE', '/beneficiarios/1', 403],
    ['operador', 'DELETE', `/escuelas/15XQA0099Z`, 403],
    ['operador', 'GET', '/usuarios', 403],
    ['operador', 'GET', '/auditoria', 403],
    ['consultor', 'GET', '/usuarios', 403],
    ['admin', 'GET', '/usuarios', 200],
    ['admin', 'GET', '/auditoria/verificar', 200],
    ['consultor', 'GET', '/escuelas', 200],
    ['operador', 'GET', '/beneficiarios/busqueda?pageSize=1', 200],
  ];
  for (const [rol, metodo, ruta, esperado] of casos) {
    test(`${rol} ${metodo} ${ruta.split('?')[0]} → ${esperado}`, async () => {
      assert.equal((await api(rol, metodo, ruta, metodo === 'POST' ? {} : undefined)).status, esperado);
    });
  }
});

describe('Sem. 4 · Módulo de escuelas', () => {
  const p = plantel(1);

  test('Consulta del catálogo real (180 planteles con conteo de alumnos)', async () => {
    const r = await api('consultor', 'GET', '/escuelas');
    assert.equal(r.status, 200);
    assert.ok(r.body.length >= 180);
    assert.ok(r.body.every((e) => /^[0-9]{2}[A-Z]{3}[0-9]{4}[A-Z0-9]$/.test(e.cct) && 'beneficiarios_activos' in e));
  });

  test('Alta: valida CCT y campos (422) y crea el plantel (201)', async () => {
    assert.equal((await api('operador', 'POST', '/escuelas', { ...p, cct: 'MAL' })).status, 422);
    assert.equal((await api('operador', 'POST', '/escuelas', { ...p, turno: 'Nocturno' })).status, 422);
    const r = await api('operador', 'POST', '/escuelas', p);
    assert.equal(r.status, 201);
    assert.equal(r.body.cct, p.cct);
  });

  test('Alta duplicada → 409', async () => {
    assert.equal((await api('operador', 'POST', '/escuelas', p)).status, 409);
  });

  test('Edición (200) y se refleja en la consulta', async () => {
    const r = await api('operador', 'PUT', `/escuelas/${p.cct}`, { nombre: `${p.nombre} Editado`, turno: 'Matutino' });
    assert.equal(r.status, 200);
    const lista = (await api('consultor', 'GET', '/escuelas')).body;
    const e = lista.find((x) => x.cct === p.cct);
    assert.equal(e.nombre, `${p.nombre} Editado`);
    assert.equal(e.turno, 'Matutino');
  });

  test('Eliminación protegida: plantel real con alumnos → 409 sin cambios', async () => {
    const real = (await api('admin', 'GET', '/escuelas')).body.find((e) => e.beneficiarios_activos > 0);
    const r = await api('admin', 'DELETE', `/escuelas/${real.cct}`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /alumno/);
    const [[existe]] = await db().query('SELECT COUNT(*) AS n FROM escuelas WHERE cct = ?', [real.cct]);
    assert.equal(Number(existe.n), 1);
  });

  test('Eliminación: CCT inexistente → 404; plantel sin historial → 204', async () => {
    assert.equal((await api('admin', 'DELETE', '/escuelas/15XQA0098Z')).status, 404);
    assert.equal((await api('admin', 'DELETE', `/escuelas/${p.cct}`)).status, 204);
    const lista = (await api('admin', 'GET', '/escuelas')).body;
    assert.ok(!lista.some((x) => x.cct === p.cct));
  });

  test('Auditoría registra alta, edición y eliminación del plantel', async () => {
    const [eventos] = await db().query(
      "SELECT accion FROM auditoria WHERE tabla_afectada = 'escuelas' AND registro_id = ? ORDER BY id DESC LIMIT 3",
      [p.cct]
    );
    assert.deepEqual(eventos.map((e) => e.accion).sort(), ['ALTA', 'EDICION', 'ELIMINACION']);
  });
});
