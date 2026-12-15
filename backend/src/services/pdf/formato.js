// Textos y formatos compartidos por el PDF y el Excel de reportes y listados.

export const ROLES = { admin: 'Administrador', operador: 'Operador', consultor: 'Consultor' };

export const esVacio = (v) => v === '' || v === null || v === undefined;
export const ISO_FECHA = /^\d{4}-\d{2}-\d{2}$/;
export const fechaCorta = (iso) => iso.split('-').reverse().join('/');
// Fechas AAAA-MM-DD dentro de un texto (p. ej. "Sí 2026-11-12") → dd/mm/aaaa.
export const fechasLegibles = (s) => s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');

export function fechaHora(d) {
  return d.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Mexico_City' });
}
// "15/12/2026, 10:30 h" (hora de la Ciudad de México).
export function fechaHoraCorta(d) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('es-MX', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Mexico_City',
    }).formatToParts(d).map((x) => [x.type, x.value])
  );
  return `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute} h`;
}

export function textoCelda(valor, tipo) {
  if (esVacio(valor)) return '';
  // Texto en una columna numérica (p. ej. "TOTAL" en la columna No.): se imprime tal cual.
  if (typeof valor === 'string' && Number.isNaN(Number(valor))) return fechasLegibles(valor);
  if (tipo === 'numero') return Number(valor).toLocaleString('es-MX');
  if (tipo === 'porcentaje') return `${(Number(valor) * 100).toFixed(1)}%`;
  return String(valor);
}

// Nombre propio en mayúsculas sostenidas → tipo título ("MARÍA DE LA LUZ" → "María de la Luz").
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);
function tipoTitulo(s) {
  if (s !== s.toUpperCase()) return s;
  return s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => (i > 0 && PARTICULAS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');
}

// "Emitió: [nombre], [rol]" — siempre nombre y rol, en el mismo formato en PDF y Excel.
export function emisor(meta) {
  const rol = ROLES[meta.rol] || meta.rol || '';
  let nombre = tipoTitulo(String(meta.autor || '').trim());
  // Una cuenta que se llama igual que su rol ("ADMINISTRADOR") no tiene nombre de persona:
  // se dice así en lugar de imprimir solo el rol.
  if (!nombre || (rol && nombre.localeCompare(rol, 'es', { sensitivity: 'base' }) === 0)) nombre = 'Cuenta sin nombre personal';
  return [nombre, rol].filter(Boolean).join(', ');
}

export const textoPeriodo = (meta) => (meta.periodo ? `Periodo del ${fechaCorta(meta.periodo.inicio)} al ${fechaCorta(meta.periodo.fin)}` : '');

// Línea de emisión del Excel.
export function lineaEmision(meta) {
  return [`Ciclo escolar ${meta.ciclo}`, textoPeriodo(meta), `Corte: ${fechaHoraCorta(meta.fecha)}`, `Emitió: ${emisor(meta)}`]
    .filter(Boolean)
    .join('   ·   ');
}

// Alineación por columna: texto a la izquierda; códigos cortos centrados; a la derecha solo
// las cantidades que se suman. La primera columna (etiqueta de fila) va a la izquierda.
export function alineacion(c, i, centradas) {
  if (c.titulo === 'No.' || (i > 0 && centradas.has(c.titulo))) return 'center';
  return c.tipo === 'texto' ? 'left' : 'right';
}
export const esSiNo = (t) => t === 'Sí' || t === 'No';

// Las fuentes estándar del PDF (Helvetica, Courier) codifican WinAnsi: acentos, Ñ, Ü, °, ², –, —,
// …, • están; lo demás se sustituye por un equivalente legible en vez de salir como basura.
const SUSTITUTOS = { '≥': '>=', '≤': '<=', '≠': '!=', '→': '->', '←': '<-', '✓': 'Sí', '✗': 'No', ' ': ' ' };
const WINANSI_EXTRA = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);
export function textoSeguro(s) {
  return [...String(s).normalize('NFC')]
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || ch === '\n' || WINANSI_EXTRA.has(ch)) return ch;
      if (SUSTITUTOS[ch]) return SUSTITUTOS[ch];
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      return base && base.codePointAt(0) <= 0xff ? base : '?';
    })
    .join('');
}
