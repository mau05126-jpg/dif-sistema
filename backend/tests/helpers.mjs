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
import { createHash, randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

const RAIZ_BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(RAIZ_BACKEND, '.env') });

export const API = (process.env.QA_API_URL || 'http://localhost:4000/api').replace(/\/$/, '');
export const PREFIJO_CCT = '15XQA';

// Cuentas de prueba por rol; se pueden sobrescribir con variables de entorno.
const CUENTAS = {
  admin: [process.env.QA_ADMIN_EMAIL || process.env.ADMIN_EMAIL || 'admin@dif.local', process.env.QA_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'admin123'],
  operador: [process.env.QA_OPERADOR_EMAIL || 'operador@dif.local', process.env.QA_OPERADOR_PASSWORD || 'operador123'],
  consultor: [process.env.QA_CONSULTOR_EMAIL || 'consultor@dif.local', process.env.QA_CONSULTOR_PASSWORD || 'consultor123'],
};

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
  const [email, password] = CUENTAS[rol];
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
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
  const r = await fetch(`${API}${ruta}`, { method: metodo, headers, body });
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
