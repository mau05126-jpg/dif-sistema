// Utilidades compartidas de la suite de verificación (npm test).
//
// Las pruebas corren EN VIVO contra la API (http://localhost:4000 por omisión) y la
// base MySQL real, así que siguen tres reglas:
//   1. Nunca leen ni imprimen datos personales del padrón: solo conteos y estructura.
//   2. Todo lo que escriben usa datos sintéticos marcados (CCT con prefijo 15XQA,
//      clasificación inexistente en la SEP; CURP que empiezan con XXQ) y se borra al
//      terminar con limpiarDatosDePrueba(), aunque la prueba falle a la mitad.
//   3. La bitácora de auditoría es inmutable (triggers): los eventos que generan las
//      pruebas se conservan como evidencia; no se intenta borrarlos.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import http from 'node:http';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { ADMIN_DEMO, ROLES_DEMO } from '../src/db/cuentasDemo.js';

const RAIZ_BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(RAIZ_BACKEND, '.env') });

export const API = (process.env.QA_API_URL || 'http://127.0.0.1:4000/api').replace(/\/$/, '');

// El límite de intentos de inicio de sesión es por IP de origen. Cada archivo de
// pruebas corre en su propio proceso y sale desde una dirección de loopback propia
// (127.0.0.2–251, fijada con localAddress: en Windows el destino no cambia el
// origen), así los intentos fallidos que provocan las pruebas no se acumulan entre
// corridas ni bloquean el login del navegador (127.0.0.1 / ::1).
const ORIGEN = /^http:\/\/(127\.|localhost)/.test(API) ? `127.0.0.${2 + randomInt(250)}` : undefined;

/** fetch mínimo sobre node:http con la dirección de origen de este proceso. */
export async function fetchQA(url, { method = 'GET', headers = {}, body } = {}) {
  // Request serializa el cuerpo (JSON o FormData multipart) y su Content-Type.
  const peticion = new Request(url, { method, headers, body });
  const datos = body === undefined ? null : Buffer.from(await peticion.arrayBuffer());
  const cabeceras = Object.fromEntries(peticion.headers);
  if (datos) cabeceras['content-length'] = String(datos.length);
  return new Promise((resolver, rechazar) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: cabeceras, localAddress: ORIGEN }, (res) => {
      const trozos = [];
      res.on('data', (t) => trozos.push(t));
      res.on('end', () => {
        const buffer = Buffer.concat(trozos);
        resolver({
          status: res.statusCode,
          headers: { get: (n) => res.headers[n.toLowerCase()] ?? null },
          json: async () => JSON.parse(buffer.toString('utf8')),
          arrayBuffer: async () => buffer,
        });
      });
    });
    req.on('error', rechazar);
    req.end(datos ?? undefined);
  });
}
export const PREFIJO_CCT = '15XQA';

// Cuentas por rol: QA_<ROL>_EMAIL / QA_<ROL>_PASSWORD (en backend/.env o el entorno).
// Sin ellas, y solo fuera de producción, se usan las cuentas de demostración que
// siembra la API (src/db/cuentasDemo.js); en producción la suite exige las variables.
export function cuenta(rol) {
  const email = process.env[`QA_${rol.toUpperCase()}_EMAIL`];
  const password = process.env[`QA_${rol.toUpperCase()}_PASSWORD`];
  if (email && password) return [email, password];
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Defina QA_${rol.toUpperCase()}_EMAIL y QA_${rol.toUpperCase()}_PASSWORD para correr la suite en producción`);
  }
  const demo = rol === 'admin' ? ADMIN_DEMO : ROLES_DEMO.find((c) => c.rol === rol);
  return [demo.email, demo.password];
}

const DIR_DOCUMENTOS = process.env.DOCUMENTOS_DIR ? path.resolve(process.env.DOCUMENTOS_DIR) : path.join(RAIZ_BACKEND, 'storage/documentos');
const DIR_REPORTES = process.env.REPORTES_DIR ? path.resolve(process.env.REPORTES_DIR) : path.join(RAIZ_BACKEND, 'storage/reportes');

let pool;
export function db() {
  pool ??= mysql.createPool({
    host: process.env.MYSQL_HOST || 'localhost',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE || 'dif_sistema',
    dateStrings: true,
    connectionLimit: 2,
  });
  return pool;
}
export const cerrarDb = async () => {
  if (pool) await pool.end();
  pool = undefined;
};

export async function contarActivos() {
  const [[{ n }]] = await db().query('SELECT COUNT(*) AS n FROM beneficiarios WHERE activo = 1');
  return Number(n);
}

const tokens = {};
export async function token(rol) {
  if (tokens[rol]) return tokens[rol];
  const [email, password] = cuenta(rol);
  const r = await fetchQA(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (r.status !== 200) throw new Error(`No se pudo iniciar sesión como ${rol} (${r.status}). ¿Está levantado el backend?`);
  tokens[rol] = (await r.json()).token;
  return tokens[rol];
}

/** Petición JSON autenticada. `rol` null = sin token. Devuelve { status, body, headers }. */
export async function api(rol, metodo, ruta, cuerpo) {
  const headers = {};
  if (rol) headers.Authorization = `Bearer ${await token(rol)}`;
  let body;
  if (cuerpo instanceof FormData) body = cuerpo;
  else if (cuerpo !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(cuerpo);
  }
  const r = await fetchQA(`${API}${ruta}`, { method: metodo, headers, body });
  const tipo = r.headers.get('content-type') || '';
  const datos = r.status === 204 ? null : tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, body: datos, headers: r.headers };
}

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

// Archivos mínimos válidos para la revisión de firma del servidor. Llevan bytes
// aleatorios para que su SHA-256 nunca choque con el control de duplicados.
export const pdfDePrueba = () =>
  Buffer.concat([Buffer.from('%PDF-1.4\n% prueba QA '), Buffer.from(randomBytes(16).toString('hex')), Buffer.from('\n%%EOF\n')]);
export const pngDePrueba = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);

export function formulario(campos, archivo, nombre, mime) {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  if (archivo) f.append('archivo', new Blob([archivo], { type: mime }), nombre);
  return f;
}

// CURP sintética con formato oficial y dígito verificador RENAPO correcto.
const DICCIONARIO_CURP = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
export function digitoCurp(base17) {
  let suma = 0;
  for (let i = 0; i < 17; i += 1) suma += DICCIONARIO_CURP.indexOf(base17[i]) * (18 - i);
  return String((10 - (suma % 10)) % 10);
}
export function curpSintetica(letra = 'A', nacimiento = '180315', sexo = 'H') {
  const base = `XXQ${letra}${nacimiento}${sexo}MCQZXA`;
  return base + digitoCurp(base);
}

export const plantel = (n, extra = {}) => ({
  cct: `${PREFIJO_CCT}${String(n).padStart(4, '0')}Z`,
  nombre: `Plantel QA Automatizado ${n}`,
  localidad: `Localidad QA ${n}`,
  nivel: 'Primaria',
  turno: 'Vespertino',
  ...extra,
});

/**
 * Borra TODO lo que las pruebas pudieron dejar (planteles 15XQA…, sus alumnos y
 * documentos con sus archivos, y los reportes cuyos ids se indiquen). Se llama en
 * el after() de cada archivo, así que también limpia ejecuciones interrumpidas.
 */
export async function limpiarDatosDePrueba({ reportes = [] } = {}) {
  const c = db();
  const patron = `${PREFIJO_CCT}%`;
  const [docs] = await c.query(
    `SELECT d.id, d.archivo FROM documentos d
      LEFT JOIN beneficiarios b ON b.id = d.beneficiario_id
      WHERE d.escuela_cct LIKE ? OR b.escuela_cct LIKE ?`,
    [patron, patron]
  );
  if (docs.length) await c.query('DELETE FROM documentos WHERE id IN (?)', [docs.map((d) => d.id)]);
  await c.query('DELETE FROM beneficiarios WHERE escuela_cct LIKE ?', [patron]);
  await c.query('DELETE FROM escuelas WHERE cct LIKE ?', [patron]);
  let archivosReporte = [];
  if (reportes.length) {
    const [filas] = await c.query('SELECT archivo FROM reportes_emitidos WHERE id IN (?)', [reportes]);
    archivosReporte = filas.filter((f) => f.archivo).map((f) => path.join(DIR_REPORTES, path.basename(f.archivo)));
    await c.query('DELETE FROM reportes_emitidos WHERE id IN (?)', [reportes]);
  }
  const archivos = [...docs.map((d) => path.join(DIR_DOCUMENTOS, path.basename(d.archivo))), ...archivosReporte];
  await Promise.all(archivos.map((a) => unlink(a).catch(() => {})));
}

export const DIR = { documentos: DIR_DOCUMENTOS, reportes: DIR_REPORTES };

// PDF mínimo armado a mano: cada objeto con su desplazamiento exacto en la tabla xref.
// Un comentario aleatorio hace único cada archivo (su SHA-256 nunca se repite, así
// no lo reutiliza la caché de análisis OCR ni el control de duplicados).
function armarPdf(cuerpos) {
  const partes = [Buffer.from(`%PDF-1.4\n% QA ${randomBytes(8).toString('hex')}\n`)];
  const desplazamientos = [];
  let largo = partes[0].length;
  cuerpos.forEach((cuerpo, i) => {
    desplazamientos.push(largo);
    const objeto = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(cuerpo, 'latin1'), Buffer.from('\nendobj\n')]);
    partes.push(objeto);
    largo += objeto.length;
  });
  const xref = `xref\n0 ${cuerpos.length + 1}\n0000000000 65535 f \n${desplazamientos.map((d) => `${String(d).padStart(10, '0')} 00000 n \n`).join('')}`;
  partes.push(Buffer.from(`${xref}trailer\n<< /Size ${cuerpos.length + 1} /Root 1 0 R >>\nstartxref\n${largo}\n%%EOF\n`));
  return Buffer.concat(partes);
}

/** PDF con capa de texto: una página por elemento de `paginas` (texto ASCII, un renglón). */
export function pdfConTexto(paginas) {
  const n = paginas.length;
  // 1 catálogo, 2 páginas, 3 fuente; luego, por página, la página y su contenido.
  const hijos = paginas.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const cuerpos = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${hijos}] /Count ${n} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [i, texto] of paginas.entries()) {
    const flujo = texto ? `BT /F1 12 Tf 50 700 Td (${texto.replace(/[\()]/g, '\$&')}) Tj ET` : '';
    cuerpos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    cuerpos.push(`<< /Length ${Buffer.byteLength(flujo, 'latin1')} >>\nstream\n${flujo}\nendstream`);
  }
  return armarPdf(cuerpos);
}

/** PDF escaneado: una sola página que es una imagen JPEG (sin capa de texto). */
export function pdfConImagen(jpeg, ancho, alto) {
  const flujo = `q 612 0 0 792 0 0 cm /Im0 Do Q`;
  return armarPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${ancho} /Height ${alto} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      Buffer.from('\nendstream'),
    ]),
    `<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`,
  ]);
}
