// DICIEMBRE, SEM. 2: usuarios, permisos y seguridad de acceso. Matriz de roles contra
// rutas protegidas, tokens manipulados, revocación inmediata de la sesión, cambio
// obligatorio de contraseña temporal, límite de intentos de inicio de sesión y
// rechazo de archivos con contenido falso.
//
// Usa UNA cuenta de QA fija (qa.seguridad@dif.local, rol Operador): se reactiva al
// empezar y se deja DESACTIVADA al terminar. No se puede borrar porque la bitácora
// inmutable registra sus cambios de contraseña (FK auditoria → usuarios).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import {
  API, api, cerrarDb, cuenta, fetchQA, contarActivos, db, formulario, limpiarDatosDePrueba, pdfDePrueba, plantel,
} from './helpers.mjs';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env') });

const QA_EMAIL = 'qa.seguridad@dif.local';
const p = plantel(5);
let activosAntes;
let qaId;
let temporal;

const login = (email, password) =>
  fetchQA(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
const conToken = (t, ruta, opciones = {}) =>
  fetchQA(`${API}${ruta}`, { ...opciones, headers: { ...(opciones.headers || {}), Authorization: `Bearer ${t}` } });
const nuevaClave = () => `QaSeguridad-${Math.random().toString(36).slice(2, 8)}-9`;

before(async () => {
  await limpiarDatosDePrueba();
  activosAntes = await contarActivos();
  assert.equal((await api('admin', 'POST', '/escuelas', p)).status, 201);

  // Cuenta de QA: se crea la primera vez; después se reactiva y se le asigna una
  // contraseña temporal nueva (restablecer también invalida sesiones anteriores).
  const existente = (await api('admin', 'GET', '/usuarios')).body.find((u) => u.email === QA_EMAIL);
  if (!existente) {
    const r = await api('admin', 'POST', '/usuarios', { nombre: 'QA Seguridad (pruebas automatizadas)', cargo: 'Cuenta de pruebas', email: QA_EMAIL, rol: 'operador' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    qaId = r.body.usuario.id;
    temporal = r.body.passwordTemporal;
  } else {
    qaId = existente.id;
    if (!existente.activo) assert.equal((await api('admin', 'PATCH', `/usuarios/${qaId}/estado`, { activo: true })).status, 200);
    const r = await api('admin', 'POST', `/usuarios/${qaId}/restablecer-password`);
    assert.equal(r.status, 200);
    temporal = r.body.passwordTemporal;
  }
});

after(async () => {
  if (qaId) await api('admin', 'PATCH', `/usuarios/${qaId}/estado`, { activo: false });
  await limpiarDatosDePrueba();
  assert.equal(await contarActivos(), activosAntes, 'las pruebas no deben alterar a los alumnos activos');
  await cerrarDb();
});

describe('Matriz de roles contra rutas protegidas', () => {
  // [método, ruta, cuerpo, admin, operador, consultor]. "ok" = permitido: pasa el
  // control de acceso y responde sin 403 (los cuerpos vacíos o ids inexistentes
  // hacen que la petición permitida termine en 4xx de validación, sin escribir nada).
  const NO_EXISTE = 999999999;
  const matriz = [
    ['GET', '/dashboard/stats', undefined, 'ok', 'ok', 'ok'],
    ['GET', '/escuelas', undefined, 'ok', 'ok', 'ok'],
    ['GET', '/beneficiarios/busqueda?pageSize=1', undefined, 'ok', 'ok', 'ok'],
    ['GET', '/reportes', undefined, 'ok', 'ok', 'ok'],
    ['GET', '/documentos/catalogo', undefined, 'ok', 'ok', 'ok'],
    ['POST', '/escuelas', {}, 'ok', 'ok', 403],
    ['PUT', '/escuelas/15XQA0099Z', {}, 'ok', 'ok', 403],
    ['DELETE', '/escuelas/15XQA0099Z', undefined, 'ok', 403, 403],
    ['POST', '/beneficiarios', {}, 'ok', 'ok', 403],
    ['PUT', `/beneficiarios/${NO_EXISTE}`, {}, 'ok', 'ok', 403],
    ['DELETE', `/beneficiarios/${NO_EXISTE}`, undefined, 'ok', 'ok', 403],
    ['POST', '/beneficiarios/registro-manual', {}, 'ok', 'ok', 403],
    ['DELETE', `/documentos/${NO_EXISTE}`, undefined, 'ok', 'ok', 403],
    ['POST', '/casos', {}, 'ok', 'ok', 403],
    ['DELETE', `/casos/${NO_EXISTE}`, undefined, 'ok', 'ok', 403],
    ['GET', '/usuarios', undefined, 'ok', 403, 403],
    ['POST', '/usuarios', {}, 'ok', 403, 403],
    ['PATCH', `/usuarios/${NO_EXISTE}/estado`, {}, 'ok', 403, 403],
    ['POST', `/usuarios/${NO_EXISTE}/restablecer-password`, undefined, 'ok', 403, 403],
    ['GET', '/auditoria', undefined, 'ok', 403, 403],
    ['GET', '/auditoria/verificar', undefined, 'ok', 403, 403],
  ];
  const roles = ['admin', 'operador', 'consultor'];
  for (const [metodo, ruta, cuerpo, ...esperados] of matriz) {
    test(`${metodo} ${ruta.split('?')[0]} → ${esperados.map((e, i) => `${roles[i]}:${e}`).join(' ')}`, async () => {
      for (const [i, rol] of roles.entries()) {
        const { status } = await api(rol, metodo, ruta, cuerpo);
        if (esperados[i] === 'ok') assert.ok(status !== 403 && status !== 401 && status < 500, `${rol} → ${status}`);
        else assert.equal(status, esperados[i], `${rol}`);
      }
    });
  }

  test('Sin token, todas las rutas protegidas responden 401', async () => {
    for (const [metodo, ruta] of matriz) assert.equal((await api(null, metodo, ruta)).status, 401, `${metodo} ${ruta}`);
  });
});

describe('Tokens manipulados', () => {
  const payload = { id: 1, nombre: 'Intruso', email: 'x@x', rol: 'admin', sv: 0 };
  test('Firmado con otra llave → 401', async () => {
    const t = jwt.sign(payload, 'llave-falsa-de-un-atacante-de-al-menos-32-caracteres');
    assert.equal((await conToken(t, '/usuarios')).status, 401);
  });
  test('Algoritmo "none" (sin firma) → 401', async () => {
    const t = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.`;
    assert.equal((await conToken(t, '/usuarios')).status, 401);
  });
  test('Token expirado (firma válida) → 401', async () => {
    assert.ok(process.env.JWT_SECRET, 'JWT_SECRET en backend/.env');
    const t = jwt.sign({ ...payload, iat: Math.floor(Date.now() / 1000) - 7200 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await conToken(t, '/auth/me')).status, 401);
  });
  test('Rol elevado dentro de un token con versión de sesión vieja → 401', async () => {
    const t = jwt.sign({ ...payload, id: qaId, sv: -1 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await conToken(t, '/usuarios')).status, 401);
  });
});

describe('Contraseña temporal obligatoria y revocación de sesión', () => {
  let tokenTemporal;
  let tokenDefinitivo;
  let clave;

  test('Con contraseña temporal solo se permite /auth/me y cambiarla (403 CAMBIO_PASSWORD)', async () => {
    const r = await login(QA_EMAIL, temporal);
    assert.equal(r.status, 200);
    const cuerpo = await r.json();
    tokenTemporal = cuerpo.token;
    assert.equal(cuerpo.user?.debeCambiarPassword ?? jwt.decode(tokenTemporal).debeCambiarPassword ?? true, true);
    const bloqueado = await conToken(tokenTemporal, '/escuelas');
    assert.equal(bloqueado.status, 403);
    assert.equal((await bloqueado.json()).codigo, 'CAMBIO_PASSWORD');
    assert.equal((await conToken(tokenTemporal, '/auth/me')).status, 200);
  });

  test('Cambio de contraseña: reglas de complejidad (422) y contraseña actual correcta', async () => {
    const cambiar = (actual, nueva) =>
      conToken(tokenTemporal, '/auth/cambiar-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actual, nueva }) });
    assert.equal((await cambiar(temporal, 'corta1')).status, 422);
    assert.equal((await cambiar(temporal, 'solamenteletras')).status, 422);
    assert.equal((await cambiar('incorrecta-123', nuevaClave())).status, 422);
    clave = nuevaClave();
    const r = await cambiar(temporal, clave);
    assert.equal(r.status, 200);
    tokenDefinitivo = (await r.json()).token;
  });

  test('Tras el cambio: el token temporal queda revocado y el nuevo da acceso', async () => {
    assert.equal((await conToken(tokenTemporal, '/auth/me')).status, 401);
    assert.equal((await conToken(tokenDefinitivo, '/escuelas')).status, 200);
    assert.equal((await login(QA_EMAIL, temporal)).status, 401, 'la temporal ya no sirve');
  });

  test('Desactivar la cuenta revoca su sesión AL INSTANTE y bloquea el inicio de sesión (403)', async () => {
    assert.equal((await api('admin', 'PATCH', `/usuarios/${qaId}/estado`, { activo: false })).status, 200);
    assert.equal((await conToken(tokenDefinitivo, '/escuelas')).status, 401);
    assert.equal((await login(QA_EMAIL, clave)).status, 403);
  });

  test('Reactivar no revive el token anterior; restablecer la contraseña revoca sesiones', async () => {
    assert.equal((await api('admin', 'PATCH', `/usuarios/${qaId}/estado`, { activo: true })).status, 200);
    assert.equal((await conToken(tokenDefinitivo, '/escuelas')).status, 401);
    const nueva = await (await login(QA_EMAIL, clave)).json();
    assert.equal((await conToken(nueva.token, '/escuelas')).status, 200);
    assert.equal((await api('admin', 'POST', `/usuarios/${qaId}/restablecer-password`)).status, 200);
    assert.equal((await conToken(nueva.token, '/escuelas')).status, 401);
  });

  test('Protecciones de la administración de cuentas', async () => {
    const [[admin]] = await db().query("SELECT id FROM usuarios WHERE email = ? AND rol = 'admin'", [cuenta('admin')[0]]);
    assert.equal((await api('admin', 'PATCH', `/usuarios/${admin.id}/estado`, { activo: false })).status, 409, 'no puede desactivarse a sí mismo');
    assert.equal((await api('admin', 'POST', `/usuarios/${admin.id}/restablecer-password`)).status, 409);
    assert.equal((await api('admin', 'POST', '/usuarios', { nombre: 'X', email: 'no-es-correo', rol: 'operador' })).status, 422);
    assert.equal((await api('admin', 'POST', '/usuarios', { nombre: 'X', email: 'qa.x@dif.local', rol: 'superusuario' })).status, 422);
    assert.equal((await api('admin', 'POST', '/usuarios', { nombre: 'QA', email: QA_EMAIL, rol: 'operador' })).status, 409);
  });
});

describe('Límite de intentos de inicio de sesión', () => {
  test('Un intento fallido consume del límite de 10 por IP cada 15 min (cabeceras RateLimit)', async () => {
    const r = await login(QA_EMAIL, 'contraseña-incorrecta-qa-1');
    assert.equal(r.status, 401);
    const politica = r.headers.get('ratelimit-policy') || '';
    const estado = r.headers.get('ratelimit') || '';
    assert.match(politica, /^10;w=900/);
    const restantes = Number(/remaining=(\d+)/.exec(estado)?.[1]);
    assert.ok(restantes >= 0 && restantes < 10, `remaining=${restantes}`);
  });

  // Agota el límite real: bloquea TODOS los inicios de sesión desde esta IP durante
  // 15 minutos (incluido el navegador del usuario). Solo con QA_PROBAR_BLOQUEO=1.
  test('Al agotar el límite responde 429 incluso con la contraseña correcta', { skip: process.env.QA_PROBAR_BLOQUEO !== '1' && 'defina QA_PROBAR_BLOQUEO=1 (bloquea el login 15 min)' }, async () => {
    let r;
    for (let i = 0; i < 11; i += 1) r = await login(QA_EMAIL, `incorrecta-${i}`);
    assert.equal(r.status, 429);
  });
});

describe('Rechazo de archivos con contenido falso', () => {
  const subir = (archivo, nombre, mime) =>
    api('operador', 'POST', `/escuelas/${p.cct}/documentos`, formulario({ categoria: 'evidencia_foto' }, archivo, nombre, mime));

  test('Texto disfrazado de PDF → 415', async () => {
    assert.equal((await subir(Buffer.from('esto no es un PDF'), 'falso.pdf', 'application/pdf')).status, 415);
  });
  test('Ejecutable de Windows (MZ) disfrazado de imagen → 415', async () => {
    assert.equal((await subir(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]), 'foto.jpg', 'image/jpeg')).status, 415);
  });
  test('HTML con script disfrazado de PNG → 415', async () => {
    assert.equal((await subir(Buffer.from('<html><script>alert(1)</script></html>'), 'foto.png', 'image/png')).status, 415);
  });
  test('Archivo vacío → rechazado (4xx)', async () => {
    const { status } = await subir(Buffer.alloc(0), 'vacio.pdf', 'application/pdf');
    assert.ok(status >= 400 && status < 500, String(status));
  });
  test('El analizador de formatos solo acepta PDF reales → 415', async () => {
    const r = await api('operador', 'POST', '/documentos/analizar-registro', formulario({}, Buffer.from('GIF89a...'), 'formato.pdf', 'application/pdf'));
    assert.equal(r.status, 415);
  });
  test('Un PDF real sí se acepta (control positivo) y nada falso quedó guardado', async () => {
    assert.equal((await subir(pdfDePrueba(), 'evidencia.pdf', 'application/pdf')).status, 201);
    const [[{ n }]] = await db().query('SELECT COUNT(*) AS n FROM documentos WHERE escuela_cct = ?', [p.cct]);
    assert.equal(Number(n), 1);
  });
});

describe('Ajustes de Diciembre: catálogos de casos y zona horaria', () => {
  test('Casos: estado, prioridad y tipo de apoyo fuera de catálogo → 422 sin guardar', async () => {
    const [[{ n: antes }]] = await db().query('SELECT COUNT(*) AS n FROM casos');
    for (const [campo, valor] of [['estado', 'inventado'], ['prioridad', 'urgentisima'], ['tipo_apoyo', 'vacaciones']]) {
      const r = await api('operador', 'POST', '/casos', { beneficiario_id: 1, tipo_apoyo: 'alimentario', [campo]: valor });
      assert.equal(r.status, 422, campo);
      assert.ok(r.body.errores.some((e) => e.startsWith(`${campo}:`)), JSON.stringify(r.body));
    }
    const [[{ n: despues }]] = await db().query('SELECT COUNT(*) AS n FROM casos');
    assert.equal(despues, antes);
  });

  test('Los registros nuevos se guardan en hora local (UTC-6), igual que la bitácora', async () => {
    const [[{ zona }]] = await db().query('SELECT @@global.time_zone AS zona');
    assert.equal(zona, '-06:00', 'MySQL arrancado con --default-time-zone=-06:00 (docker-compose.yml)');
    const [[doc]] = await db().query('SELECT creado_en FROM documentos WHERE escuela_cct = ? ORDER BY id DESC LIMIT 1', [p.cct]);
    const [[evento]] = await db().query("SELECT fecha FROM auditoria WHERE tabla_afectada = 'documentos' ORDER BY id DESC LIMIT 1");
    const diferencia = Math.abs(new Date(doc.creado_en.replace(' ', 'T')) - new Date(evento.fecha.replace(' ', 'T'))) / 60000;
    assert.ok(diferencia < 2, `documento ${doc.creado_en} vs bitácora ${evento.fecha} (${diferencia.toFixed(1)} min)`);
  });
});
