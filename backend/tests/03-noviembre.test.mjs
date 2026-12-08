// NOVIEMBRE: biblioteca documental por CCT (carga, consulta, descarga y retiro
// lógico), reportes oficiales por escuela, localidad, ciclo escolar y turno en PDF y
// Excel con SHA-256, indicadores del Dashboard e integridad de la Auditoría Forense.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DIR, api, cerrarDb, contarActivos, db, formulario, limpiarDatosDePrueba, pngDePrueba, plantel, sha256,
} from './helpers.mjs';

const p = plantel(3);
const emitidos = [];
let activosAntes;
let docId;
let png;

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
  assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);
});
after(async () => {
  await limpiarDatosDePrueba({ reportes: emitidos.map((e) => e.id) });
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

const listaDocs = (body) => (Array.isArray(body) ? body : body.documentos);
const columna = (datos, titulo) => datos.columnas.findIndex((c) => c.titulo === titulo);

describe('Sem. 1-2 · Biblioteca digital por CCT: carga, consulta, descarga y retiro', () => {
  test('Carga de evidencia fotográfica al plantel → 201 ligada a su CCT con SHA-256', async () => {
    png = pngDePrueba();
    const r = await api('operador', 'POST', `/escuelas/${p.cct}/documentos`, formulario({ categoria: 'evidencia_foto' }, png, 'evidencia-qa.png', 'image/png'));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    docId = r.body.id;
    const [[fila]] = await db().query('SELECT escuela_cct, beneficiario_id, sha256, ciclo_escolar FROM documentos WHERE id = ?', [docId]);
    assert.equal(fila.escuela_cct, p.cct);
    assert.equal(fila.beneficiario_id, null);
    assert.equal(fila.sha256, sha256(png));
    assert.match(fila.ciclo_escolar, /^\d{4}-\d{4}$/);
  });

  test('Rechazos: mismo archivo (409), contenido no permitido (415), categoría inválida (400), Consultor (403)', async () => {
    const subir = (rol, campos, archivo, nombre, mime) => api(rol, 'POST', `/escuelas/${p.cct}/documentos`, formulario(campos, archivo, nombre, mime));
    assert.equal((await subir('operador', { categoria: 'evidencia_foto' }, png, 'otra.png', 'image/png')).status, 409);
    assert.equal((await subir('operador', { categoria: 'evidencia_foto' }, Buffer.from('no soy imagen'), 'falso.png', 'image/png')).status, 415);
    assert.equal((await subir('operador', { categoria: 'inventada' }, pngDePrueba(), 'x.png', 'image/png')).status, 400);
    assert.equal((await subir('consultor', { categoria: 'evidencia_foto' }, pngDePrueba(), 'x.png', 'image/png')).status, 403);
  });

  test('Consulta de la biblioteca del plantel', async () => {
    const r = await api('consultor', 'GET', `/escuelas/${p.cct}/documentos`);
    assert.equal(r.status, 200);
    assert.ok(listaDocs(r.body).some((d) => d.id === docId));
  });

  test('Descarga íntegra: el archivo coincide byte a byte (SHA-256)', async () => {
    const r = await api('consultor', 'GET', `/documentos/${docId}/archivo?descargar=1`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(sha256(r.body), sha256(png));
  });

  test('Plantel con documentos (sin alumnos) no se puede eliminar → 409', async () => {
    const r = await api('admin', 'DELETE', `/escuelas/${p.cct}`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /documento/);
  });

  test('Retiro lógico → 204; deja de descargarse pero la fila se conserva', async () => {
    assert.equal((await api('consultor', 'DELETE', `/documentos/${docId}`)).status, 403);
    assert.equal((await api('operador', 'DELETE', `/documentos/${docId}`)).status, 204);
    assert.equal((await api('consultor', 'GET', `/documentos/${docId}/archivo`)).status, 404);
    const [[fila]] = await db().query('SELECT activo FROM documentos WHERE id = ?', [docId]);
    assert.equal(fila.activo, 0);
  });
});

describe('Sem. 2-3 · Reportes oficiales por escuela, localidad, ruta, ciclo escolar y turno', () => {
  test('Catálogo: 7 reportes, ciclo vigente y 2 históricos', async () => {
    const r = await api('consultor', 'GET', '/reportes');
    assert.deepEqual(r.body.reportes.map((x) => x.ref), ['REP-PAD-01', 'REP-GRD-02', 'REP-NUT-03', 'REP-LOC-04', 'REP-TUR-05', 'REP-RUT-06', 'REP-ACT-07']);
    assert.equal(r.body.ciclos.length, 3);
    assert.equal(r.body.ciclos[0], r.body.cicloVigente);
  });

  test('Padrón por escuela, localidad y turno cuadran con los alumnos activos reales', async () => {
    const activos = await contarActivos();
    for (const tipo of ['padron', 'localidades', 'turnos', 'rutas']) {
      const d = (await api('consultor', 'GET', `/reportes/${tipo}/datos`)).body;
      assert.equal(d.totales[columna(d, 'Alumnos')], activos, `${tipo}: total de alumnos`);
    }
  });

  test('Ciclo histórico: misma matrícula, expediente del ciclo y nota aclaratoria', async () => {
    const { ciclos } = (await api('consultor', 'GET', '/reportes')).body;
    const vigente = (await api('consultor', 'GET', '/reportes/turnos/datos')).body;
    const historico = (await api('consultor', 'GET', `/reportes/turnos/datos?ciclo=${ciclos[1]}`)).body;
    assert.equal(historico.ciclo, ciclos[1]);
    assert.equal(historico.totales[columna(historico, 'Alumnos')], vigente.totales[columna(vigente, 'Alumnos')]);
    assert.ok(historico.notas.some((n) => n.startsWith('Ciclo histórico')));
    assert.ok(!vigente.notas.some((n) => n.startsWith('Ciclo histórico')));
  });

  test('Ciclo inválido → 400 (formato, años no consecutivos, fuera de rango)', async () => {
    for (const c of ['2026', '2025-2027', '2019-2020']) {
      assert.equal((await api('consultor', 'GET', `/reportes/turnos/datos?ciclo=${c}`)).status, 400, c);
    }
    assert.equal((await api('operador', 'POST', '/reportes/turnos', { formato: 'pdf', ciclo: '1999-2000' })).status, 400);
  });

  const emisiones = [
    ['padron', 'pdf', null, 'REP-PAD'],
    ['localidades', 'xlsx', null, 'REP-LOC'],
    ['turnos', 'pdf', null, 'REP-TUR'],
    ['turnos', 'xlsx', 'historico', 'REP-TUR'],
  ];
  for (const [tipo, formato, ciclo, prefijo] of emisiones) {
    test(`Emisión ${prefijo} en ${formato.toUpperCase()}${ciclo ? ' (ciclo histórico)' : ''} → 201 con folio y SHA-256`, async () => {
      const { ciclos } = (await api('consultor', 'GET', '/reportes')).body;
      const cuerpo = { formato, ...(ciclo ? { ciclo: ciclos[1] } : {}) };
      const r = await api('operador', 'POST', `/reportes/${tipo}`, cuerpo);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.match(r.body.folio, new RegExp(`^${prefijo}-\\d{4}-\\d{5}$`));
      assert.equal(r.body.ciclo_escolar, ciclo ? ciclos[1] : ciclos[0]);
      emitidos.push(r.body);
    });
  }

  test('Descarga de cada reporte: SHA-256 verificado y firma de archivo correcta', async () => {
    assert.equal(emitidos.length, 4);
    for (const e of emitidos) {
      const r = await api('consultor', 'GET', `/reportes/emitidos/${e.id}/archivo`);
      assert.equal(r.status, 200, e.folio);
      assert.equal(r.headers.get('x-reporte-sha256'), e.sha256);
      assert.equal(sha256(r.body), e.sha256);
      if (e.formato === 'pdf') assert.equal(r.body.subarray(0, 4).toString(), '%PDF');
      else assert.deepEqual([...r.body.subarray(0, 2)], [0x50, 0x4b]);
    }
  });

  test('Integridad: un archivo alterado después de emitirse se rechaza (409)', async () => {
    const e = emitidos[0];
    const [[{ archivo }]] = await db().query('SELECT archivo FROM reportes_emitidos WHERE id = ?', [e.id]);
    const ruta = path.join(DIR.reportes, path.basename(archivo));
    await writeFile(ruta, Buffer.concat([await readFile(ruta), Buffer.from(' ')]));
    const r = await api('consultor', 'GET', `/reportes/emitidos/${e.id}/archivo`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /SHA-256/);
  });

  test('Historial de reportes emitidos incluye los folios', async () => {
    const r = await api('consultor', 'GET', '/reportes/emitidos?pageSize=50');
    for (const e of emitidos) assert.ok(r.body.filas.some((f) => f.folio === e.folio), e.folio);
  });
});

describe('Sem. 4 · Indicadores de cobertura y estado documental', () => {
  test('Dashboard: total de activos y cobertura documental exactos', async () => {
    const d = (await api('consultor', 'GET', '/dashboard/stats')).body;
    const activos = await contarActivos();
    assert.equal(d.totalBeneficiarios, activos);
    const [estados] = await db().query('SELECT estado_registro AS e, COUNT(*) AS n FROM beneficiarios GROUP BY 1');
    for (const { e, n } of estados) assert.equal(d.estadosRegistro[e], Number(n), e);
    const esperado = Math.round((d.estadosRegistro.documentacion_entregada / activos) * 10000) / 100;
    assert.equal(d.coberturaDocumental, esperado);
  });
});

describe('Auditoría Forense', () => {
  test('Las emisiones de reportes quedaron auditadas con folio y SHA-256', async () => {
    const r = await api('admin', 'GET', '/auditoria?pageSize=todos');
    const eventos = r.body.filas.filter((e) => e.tabla_afectada === 'reportes_emitidos');
    for (const e of emitidos) {
      assert.ok(eventos.some((ev) => ev.detalles.referencia.startsWith(e.folio) && ev.detalles.sha256 === e.sha256), e.folio);
    }
  });

  test('La cadena SHA-256 de la bitácora está íntegra', async () => {
    const r = await api('admin', 'GET', '/auditoria/verificar');
    assert.equal(r.body.integra, true, r.body.motivo);
    assert.ok(r.body.eventos > 0);
  });

  test('La bitácora es inmutable: UPDATE y DELETE bloqueados por triggers', async () => {
    // Dentro de una transacción que siempre se revierte: aunque faltara un trigger,
    // la prueba fallaría sin modificar la bitácora.
    const conn = await db().getConnection();
    try {
      await conn.beginTransaction();
      const [[{ minimo }]] = await conn.query('SELECT MIN(id) AS minimo FROM auditoria');
      await assert.rejects(conn.query('UPDATE auditoria SET accion = accion WHERE id = ?', [minimo]), /inmutable/);
      await assert.rejects(conn.query('DELETE FROM auditoria WHERE id = ?', [minimo]), /inmutable/);
    } finally {
      await conn.rollback();
      conn.release();
    }
  });
});
