import { randomInt } from 'node:crypto';

// Sin caracteres que se confunden al dictarlos o copiarlos a mano (0/O, 1/I/l).
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/** Contraseña temporal de 12 caracteres con CSPRNG; siempre lleva letra y dígito. */
export function generarTemporal() {
  for (;;) {
    let clave = '';
    for (let i = 0; i < 12; i += 1) clave += ALFABETO[randomInt(ALFABETO.length)];
    if (/[A-Za-z]/.test(clave) && /\d/.test(clave)) return clave;
  }
}

export const LONGITUD_MINIMA = 10;

/** Regla para las contraseñas que elige el propio usuario. Devuelve el motivo o null. */
export function problemaDeContrasena(clave) {
  if (typeof clave !== 'string' || clave.length < LONGITUD_MINIMA) return `Debe tener al menos ${LONGITUD_MINIMA} caracteres`;
  if (clave.length > 72) return 'Debe tener como máximo 72 caracteres';
  if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(clave) || !/\d/.test(clave)) return 'Debe combinar letras y números';
  return null;
}
