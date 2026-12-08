// SEGUIMIENTO DE CASOS EN LA BITÁCORA: alta, modificación, cierre, reapertura, notas
// y eliminación de un caso dejan su evento encadenado en `auditoria`, en la misma
// transacción que el cambio. El texto libre (descripción y notas) solo queda como
// SHA-256. Un rechazo (validación o caso inexistente) no deja evento.
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { api, cerrarDb, contarActivos, curpSintetica, db, limpiarDatosDePrueba, plantel } from './helpers.mjs';

const p = plantel(7);
const DESCRIPCION = 'Descripción QA del caso: texto libre sintético';
const NOTA = 'Nota QA de seguimiento';
const sha256 = (t) => createHash('sha256').update(t).digest('hex');
let activosAntes;
let beneficiarioId;
let casoId;
let ultimoId;

// Eventos de la bitácora posteriores al último revisado (la bitácora es acumulativa).
async function eventosNuevos() {
  const [filas] = await db().query('SELECT * FROM auditoria WHERE id > ? ORDER BY id', [ultimoId]);
  if (filas.length) ultimoId = filas.at(-1).id;
  return filas.map((f) => ({ ...f, detalles: f.detalles ? JSON.parse(f.detalles) : null }));
}

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
  assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);
  const r = await api('operador', 'POST', '/beneficiarios', {
    nombre: 'ALUMNO', apellido_paterno: 'CASOS', apellido_materno: 'QA', curp: curpSintetica('K'), escuela_cct: p.cct, grado: '2', grupo: 'B',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  beneficiarioId = r.body.id;
  const [[{ maximo }]] = await db().query('SELECT COALESCE(MAX(id), 0) AS maximo FROM auditoria');
  ultimoId = maximo;
});
after(async () => {
  await limpiarDatosDePrueba(); // borra al alumno sintético y, en cascada, sus casos y notas
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Casos · registro en la bitácora de auditoría', () => {
  test('Alta de caso → 201 y evento ALTA en `casos` con la descripción solo como SHA-256', async () => {
    const r = await api('operador', 'POST', '/casos', {
      beneficiario_id: beneficiarioId, tipo_apoyo: 'alimentario', prioridad: 'alta', descripcion: DESCRIPCION, responsable: 'Responsable QA',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    casoId = r.body.id;
    const eventos = await eventosNuevos();
    assert.equal(eventos.length, 1);
    const [e] = eventos;
    assert.equal(e.accion, 'ALTA');
    assert.equal(e.tabla_afectada, 'casos');
    assert.equal(e.registro_id, String(casoId));
    assert.ok(e.usuario_id, 'el evento lleva al usuario autenticado');
    assert.equal(e.detalles.origen, 'seguimiento_caso');
    assert.equal(e.detalles.operacion, 'alta');
    assert.equal(e.detalles.beneficiario_id, beneficiarioId);
    assert.equal(e.detalles.cambios.estado.despues, 'abierto');
    assert.equal(e.detalles.cambios.prioridad.despues, 'alta');
    assert.equal(e.detalles.cambios.descripcion.sha256, sha256(DESCRIPCION));
    assert.ok(!JSON.stringify(e.detalles).includes(DESCRIPCION), 'el texto libre no se copia en claro');
  });

  test('Modificación (en_proceso, prioridad) → EDICION con solo los campos que cambiaron', async () => {
    const r = await api('operador', 'PUT', `/casos/${casoId}`, { estado: 'en_proceso', prioridad: 'media' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [e] = await eventosNuevos();
    assert.equal(e.accion, 'EDICION');
    assert.equal(e.detalles.operacion, 'modificacion');
    assert.deepEqual(Object.keys(e.detalles.cambios).sort(), ['estado', 'prioridad']);
    assert.deepEqual(e.detalles.cambios.estado, { antes: 'abierto', despues: 'en_proceso' });
  });

  test('Guardar sin cambios reales → 200 sin evento', async () => {
    assert.equal((await api('operador', 'PUT', `/casos/${casoId}`, { estado: 'en_proceso' })).status, 200);
    assert.equal((await eventosNuevos()).length, 0);
  });

  test('Nota de seguimiento → 201 y evento ALTA en `notas_caso` con SHA-256 del texto', async () => {
    const r = await api('operador', 'POST', `/casos/${casoId}/notas`, { nota: NOTA });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const [e] = await eventosNuevos();
    assert.equal(e.accion, 'ALTA');
    assert.equal(e.tabla_afectada, 'notas_caso');
    assert.equal(e.registro_id, String(r.body.id));
    assert.equal(e.detalles.operacion, 'nota');
    assert.equal(e.detalles.caso_id, casoId);
    assert.equal(e.detalles.texto_sha256, sha256(NOTA));
    assert.ok(!JSON.stringify(e.detalles).includes(NOTA));
  });

  test('Cierre → EDICION "cierre" con fecha de cierre; reapertura → "reapertura" y la fecha se limpia', async () => {
    const cierre = await api('operador', 'PUT', `/casos/${casoId}`, { estado: 'cerrado' });
    assert.equal(cierre.status, 200);
    assert.ok(cierre.body.fecha_cierre);
    const [e1] = await eventosNuevos();
    assert.equal(e1.detalles.operacion, 'cierre');
    assert.deepEqual(e1.detalles.cambios.estado, { antes: 'en_proceso', despues: 'cerrado' });
    assert.equal(e1.detalles.cambios.fecha_cierre.despues, cierre.body.fecha_cierre);

    const reapertura = await api('operador', 'PUT', `/casos/${casoId}`, { estado: 'abierto' });
    assert.equal(reapertura.body.fecha_cierre, null);
    const [e2] = await eventosNuevos();
    assert.equal(e2.detalles.operacion, 'reapertura');
    assert.equal(e2.detalles.cambios.fecha_cierre.despues, null);
  });

  test('Rechazos (422 catálogo, 404 caso inexistente, 403 Consultor) no dejan evento', async () => {
    assert.equal((await api('operador', 'PUT', `/casos/${casoId}`, { estado: 'inventado' })).status, 422);
    assert.equal((await api('operador', 'PUT', '/casos/999999999', { estado: 'cerrado' })).status, 404);
    assert.equal((await api('operador', 'POST', '/casos/999999999/notas', { nota: 'x' })).status, 404);
    assert.equal((await api('consultor', 'POST', `/casos/${casoId}/notas`, { nota: 'x' })).status, 403);
    assert.equal((await api('operador', 'POST', '/casos', { beneficiario_id: 999999999, tipo_apoyo: 'otro' })).status, 404);
    assert.equal((await eventosNuevos()).length, 0);
  });

  test('Eliminación → ELIMINACION con el estado previo y las notas borradas en cascada', async () => {
    assert.equal((await api('operador', 'DELETE', `/casos/${casoId}`)).status, 204);
    const [e] = await eventosNuevos();
    assert.equal(e.accion, 'ELIMINACION');
    assert.equal(e.tabla_afectada, 'casos');
    assert.equal(e.detalles.operacion, 'eliminacion');
    assert.equal(e.detalles.notasEliminadas, 1);
    assert.equal(e.detalles.cambios.estado.antes, 'abierto');
    assert.equal(e.detalles.cambios.estado.despues, null);
  });

  test('La cadena SHA-256 sigue íntegra con los eventos de casos', async () => {
    const r = await api('admin', 'GET', '/auditoria/verificar');
    assert.equal(r.status, 200);
    assert.equal(r.body.integra, true, JSON.stringify(r.body));
  });
});
