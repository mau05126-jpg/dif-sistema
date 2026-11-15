import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Almacén de archivos de expedientes. Carpeta privada (nunca se sirve con
// express.static): los archivos solo salen por GET /api/documentos/:id/archivo,
// que exige JWT. Por defecto backend/storage/documentos (ignorada por git);
// se puede mover con DOCUMENTOS_DIR, p. ej. a un volumen de Docker.
const DIR_POR_DEFECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/documentos');
export const DOCUMENTOS_DIR = process.env.DOCUMENTOS_DIR ? path.resolve(process.env.DOCUMENTOS_DIR) : DIR_POR_DEFECTO;

mkdirSync(DOCUMENTOS_DIR, { recursive: true });

// El tipo se decide por los primeros bytes del contenido ("firma"), no por la
// extensión ni por el Content-Type que manda el navegador, que se pueden falsear.
const FIRMAS = [
  { mime: 'application/pdf', ext: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
];

export function detectarTipo(buffer) {
  return FIRMAS.find((f) => f.bytes.every((b, i) => buffer[i] === b)) || null;
}

/** Valida el contenido, lo escribe con nombre UUID y devuelve sus metadatos (incluido el SHA-256 real). */
export async function guardarDocumento(buffer) {
  const tipo = detectarTipo(buffer);
  if (!tipo) {
    throw Object.assign(new Error('El archivo no es un PDF, JPG o PNG válido'), { status: 415 });
  }
  const archivo = `${randomUUID()}.${tipo.ext}`;
  await writeFile(rutaDocumento(archivo), buffer, { flag: 'wx' }); // wx: nunca sobrescribe
  return {
    archivo,
    mime: tipo.mime,
    tamano_bytes: buffer.length,
    sha256: sha256De(buffer),
  };
}

export function sha256De(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Documentos ACTIVOS con el mismo contenido (SHA-256) que ya pertenecen al mismo
 * alumno o al mismo plantel. Primero los del alumno. `db` es el pool o una conexión.
 * Sirve para no archivar dos veces el mismo PDF en un expediente o en una Biblioteca.
 */
export async function buscarDuplicadosActivos(db, sha256, { beneficiarioId = null, escuelaCct = null } = {}) {
  const condiciones = [];
  const params = [sha256];
  if (beneficiarioId) {
    condiciones.push('d.beneficiario_id = ?');
    params.push(beneficiarioId);
  }
  if (escuelaCct) {
    condiciones.push('d.escuela_cct = ?');
    params.push(escuelaCct);
  }
  if (!condiciones.length) return [];
  const [rows] = await db.query(
    `SELECT d.id, d.beneficiario_id, d.escuela_cct, d.categoria, d.ciclo_escolar, d.nombre_original, d.sha256, d.creado_en,
            d.subido_por, u.nombre AS subido_por_nombre, u.rol AS subido_por_rol
       FROM documentos d LEFT JOIN usuarios u ON u.id = d.subido_por
      WHERE d.activo = 1 AND d.sha256 = ? AND (${condiciones.join(' OR ')})
      ORDER BY (d.beneficiario_id <=> ?) DESC, d.id`,
    [...params, beneficiarioId]
  );
  return rows;
}

/** Texto corto para avisos: "documento #14 (ciclo 2026-2027, plantel 15EPR1975M)". */
export function describirDocumento(d) {
  return `documento #${d.id} (ciclo ${d.ciclo_escolar}${d.escuela_cct ? `, plantel ${d.escuela_cct}` : ''})`;
}

// `archivo` siempre lo genera guardarDocumento; basename() descarta cualquier
// intento de recorrer rutas (../) si el valor llegara alterado.
export function rutaDocumento(archivo) {
  return path.join(DOCUMENTOS_DIR, path.basename(archivo));
}

export async function borrarArchivo(archivo) {
  await unlink(rutaDocumento(archivo)).catch(() => {});
}
