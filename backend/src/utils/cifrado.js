import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { LLAVE_CIFRADO } from './config.js';

// Cifrado en reposo de los datos sensibles del padrón (CURP del alumno y datos del
// tutor) con AES-256-GCM: cifrado autenticado, así que un valor alterado en la
// base no se descifra en silencio a otra cosa, sino que falla.
//
// Formato guardado en la columna:  v1:<base64(iv[12] | etiqueta[16] | cifrado)>
// Cada valor lleva su propio IV aleatorio: la misma CURP cifrada dos veces da
// textos distintos, por lo que en la columna cifrada no se puede buscar ni
// comparar. Para eso existe el índice de búsqueda:
//
//   hashBusqueda(valor) = HMAC-SHA-256(llave_indice, valor normalizado)
//
// Es SHA-256 con llave (HMAC) y no un SHA-256 simple porque una CURP es predecible
// (iniciales, fecha de nacimiento, sexo, estado): con un hash sin llave bastaría
// generar candidatas y compararlas. Sin la llave, el índice no revela la CURP.
//
// De CIFRADO_LLAVE (32 bytes en hex, backend/.env) se derivan dos subllaves
// independientes con HKDF: una para AES y otra para el índice HMAC.
// Si la llave se pierde, los datos cifrados NO se pueden recuperar.

const VERSION = 'v1:';
const llaveAes = Buffer.from(hkdfSync('sha256', LLAVE_CIFRADO, Buffer.alloc(0), 'dif/aes-256-gcm', 32));
const llaveIndice = Buffer.from(hkdfSync('sha256', LLAVE_CIFRADO, Buffer.alloc(0), 'dif/indice-hmac-sha256', 32));

const vacio = (v) => v === null || v === undefined || String(v).trim() === '';

export function estaCifrado(valor) {
  return typeof valor === 'string' && valor.startsWith(VERSION);
}

/** Cifra un texto. Vacío o nulo → null (no se cifra la ausencia de dato). */
export function cifrar(valor) {
  if (vacio(valor)) return null;
  const iv = randomBytes(12);
  const cifrador = createCipheriv('aes-256-gcm', llaveAes, iv);
  const datos = Buffer.concat([cifrador.update(String(valor), 'utf8'), cifrador.final()]);
  return VERSION + Buffer.concat([iv, cifrador.getAuthTag(), datos]).toString('base64');
}

/**
 * Descifra un valor guardado. Un valor sin el prefijo "v1:" se devuelve tal cual
 */
export function descifrar(valor) {
  if (!estaCifrado(valor)) return valor ?? null;
  const bruto = Buffer.from(valor.slice(VERSION.length), 'base64');
  const descifrador = createDecipheriv('aes-256-gcm', llaveAes, bruto.subarray(0, 12));
  descifrador.setAuthTag(bruto.subarray(12, 28));
  return Buffer.concat([descifrador.update(bruto.subarray(28)), descifrador.final()]).toString('utf8');
}

/** Índice de búsqueda exacta (64 hex). Mayúsculas y sin espacios: CURP "abc " = "ABC". */
export function hashBusqueda(valor) {
  if (vacio(valor)) return null;
  return createHmac('sha256', llaveIndice).update(String(valor).trim().toUpperCase()).digest('hex');
}

// ---- Beneficiarios ----

// Columnas de `beneficiarios` que se guardan cifradas.
export const CAMPOS_CIFRADOS = ['curp', 'tutor_nombre', 'tutor_curp', 'tutor_telefono'];

// La CURP sin homoclave ni dígito verificador (16 caracteres) identifica a la misma
// persona aunque esos 2 caracteres se hayan capturado mal (ver vinculacionPadron.js).
export const hashCurp = (curp) => hashBusqueda(curp);
export const hashCurpBase = (curp) => (vacio(curp) || String(curp).trim().length < 16 ? null : hashBusqueda(String(curp).trim().slice(0, 16)));

/**
 * Convierte columnas en claro a como se guardan: cifra las sensibles presentes y,
 * si viene `curp`, agrega sus índices `curp_hash` y `curp_base_hash`.
 * Solo toca las llaves presentes en `datos` (sirve igual para INSERT y UPDATE parcial).
 */
export function cifrarBeneficiario(datos) {
  const salida = { ...datos };
  for (const campo of CAMPOS_CIFRADOS) {
    if (campo in salida) salida[campo] = cifrar(salida[campo]);
  }
  if ('curp' in datos) {
    salida.curp_hash = hashCurp(datos.curp);
    salida.curp_base_hash = hashCurpBase(datos.curp);
  }
  return salida;
}

/** Fila de la base → objeto para la API: descifra y quita los índices internos. */
export function descifrarBeneficiario(fila) {
  if (!fila) return fila;
  const { curp_hash, curp_base_hash, ...salida } = fila;
  for (const campo of CAMPOS_CIFRADOS) {
    if (campo in salida) salida[campo] = descifrar(salida[campo]);
  }
  return salida;
}
