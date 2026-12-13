// Diciembre · Actividad reciente del tablero a partir de la bitácora de auditoría.
//
// El tablero mostraba solo los últimos casos de seguimiento: un sistema en uso (con
// documentos subidos y reportes emitidos) aparecía "sin actividad". Ahora la tabla
// sale de la auditoría, con un resumen seguro de cada evento.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { api, cerrarDb, contarActivos, limpiarDatosDePrueba, plantel } from './helpers.mjs';

const QA_EMAIL = 'qa.seguridad@dif.local'; // la misma cuenta de pruebas de 05-seguridad
const p = plantel(1001);
let activosAntes;
let qaId;

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
});
after(async () => {
  if (qaId) await api('admin', 'PATCH', `/usuarios/${qaId}/estado`, { activo: false });
  await limpiarDatosDePrueba();
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Dic · Actividad reciente del tablero desde la bitácora', () => {
  test('Un alta de plantel aparece como el movimiento más reciente, con enlace y autor', async () => {
    const antes = (await api('operador', 'GET', '/dashboard/stats')).body.actividadHoy;
    assert.equal((await api('operador', 'POST', '/escuelas', p)).status, 201);

    const d = (await api('operador', 'GET', '/dashboard/stats')).body;
    assert.ok(Array.isArray(d.actividad) && d.actividad.length <= 8, 'máximo 8 movimientos');
    const ultimo = d.actividad[0];
    assert.equal(ultimo.tabla, 'escuelas');
    assert.equal(ultimo.accion, 'ALTA');
    assert.equal(ultimo.enlace, '/escuelas');
    assert.ok(ultimo.referencia?.includes(p.cct) || ultimo.referencia?.includes(p.nombre), 'la referencia identifica al plantel');
    assert.ok(ultimo.usuario && ultimo.usuario !== 'Sistema', 'muestra quién lo hizo');
    assert.ok(d.actividadHoy >= antes + 1, 'cuenta el movimiento de hoy');
  });

  test('Solo viaja un resumen: sin IP, sin hashes y sin el detalle de cambios', async () => {
    const d = (await api('consultor', 'GET', '/dashboard/stats')).body;
    const permitidas = ['id', 'fecha', 'accion', 'tabla', 'origen', 'referencia', 'usuario', 'enlace'].sort();
    for (const e of d.actividad) assert.deepEqual(Object.keys(e).sort(), permitidas);
    assert.equal(d.recientes, undefined, 'la lista antigua de casos ya no se envía');
  });

  test('Los movimientos de cuentas de usuario solo los ve el Administrador', async () => {
    const existente = (await api('admin', 'GET', '/usuarios')).body.find((u) => u.email === QA_EMAIL);
    if (existente) {
      qaId = existente.id;
      assert.equal((await api('admin', 'POST', `/usuarios/${qaId}/restablecer-password`)).status, 200);
    } else {
      const r = await api('admin', 'POST', '/usuarios', { nombre: 'QA Seguridad (pruebas automatizadas)', cargo: 'Cuenta de pruebas', email: QA_EMAIL, rol: 'operador' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      qaId = r.body.usuario.id;
    }

    const admin = (await api('admin', 'GET', '/dashboard/stats')).body;
    assert.equal(admin.actividad[0].tabla, 'usuarios', 'el Administrador ve el movimiento de la cuenta');
    assert.equal(admin.actividad[0].enlace, '/usuarios');

    for (const rol of ['operador', 'consultor']) {
      const d = (await api(rol, 'GET', '/dashboard/stats')).body;
      assert.ok(d.actividad.every((e) => e.tabla !== 'usuarios'), `${rol} no ve movimientos de cuentas`);
      assert.ok(d.actividadHoy <= admin.actividadHoy, `${rol} tampoco los cuenta`);
    }
  });
});
