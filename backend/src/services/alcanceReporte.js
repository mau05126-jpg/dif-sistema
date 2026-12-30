import pool from '../db/database.js';

// Alcance de un Reporte Oficial: por omisión, todo el municipio; con filtros (escuela, nivel o
// localidad), un reporte PARCIAL. Los tres son datos del plantel, así que todas las consultas
// filtran por la tabla `escuelas` (alias `e`). Un reporte parcial lo dice en el encabezado, en
// sus notas y en la auditoría, y sus porcentajes usan como base a los alumnos filtrados.

const FILTROS = {
  cct: { etiqueta: 'Escuela', columna: 'cct' },
  nivel: { etiqueta: 'Nivel', columna: 'nivel' },
  localidad: { etiqueta: 'Localidad', columna: 'localidad' },
};

export const SIN_FILTRO = Object.freeze({ sql: '', params: [], texto: null });
const REPARTO = '% del padrón';
export const REPARTO_PARCIAL = '% del total';

const error400 = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });

/** Condición SQL sobre `escuelas e`: con qué palabra empieza ("WHERE" o "AND"), o '' sin filtro. */
export const condicion = (filtro, palabra) => (filtro.sql ? ` ${palabra} ${filtro.sql}` : '');

/**
 * Lee cct / nivel / localidad de la petición. Rechaza (400) un filtro que el reporte no admite
 * —nunca se ignora en silencio: el archivo saldría completo sin avisar— o que no coincide con
 * ningún plantel. Devuelve { sql, params, texto }.
 */
export async function filtroOError(reporte, fuente = {}) {
  const pedidos = Object.keys(FILTROS).filter((k) => fuente?.[k] !== undefined && fuente[k] !== null && fuente[k] !== '');
  if (!pedidos.length) return SIN_FILTRO;
  for (const k of pedidos) {
    if (typeof fuente[k] !== 'string' || fuente[k].length > 200) throw error400(`Filtro "${FILTROS[k].etiqueta}" no válido`);
    if (!reporte.filtros.includes(k)) throw error400(`El reporte "${reporte.titulo}" no se filtra por ${FILTROS[k].etiqueta.toLowerCase()}`);
  }
  const sql = pedidos.map((k) => `e.${FILTROS[k].columna} = ?`).join(' AND ');
  const params = pedidos.map((k) => fuente[k]);
  const [planteles] = await pool.query(`SELECT e.cct, e.nombre FROM escuelas e WHERE ${sql} LIMIT 1`, params);
  if (!planteles.length) throw error400('Ningún plantel coincide con los filtros elegidos');
  const valor = (k) => (k === 'cct' ? `${planteles[0].nombre} (${planteles[0].cct})` : fuente[k]);
  return { sql, params, texto: `Reporte parcial · ${pedidos.map((k) => `${FILTROS[k].etiqueta}: ${valor(k)}`).join(' · ')}` };
}

const renombrar = (texto) => texto.replaceAll(REPARTO, REPARTO_PARCIAL);
const conColumnas = (columnas) => columnas.map((c) => (c.titulo === REPARTO ? { ...c, titulo: REPARTO_PARCIAL } : c));

/**
 * El reporte con su alcance: { reporte, consultar(ciclo, periodo) }. Sin filtro no cambia nada.
 * Con filtro, "% del padrón" pasa a "% del total" (100% ya no es el padrón del municipio).
 */
export function conAlcance(reporte, filtro) {
  if (!filtro.sql) return { reporte, consultar: (ciclo, periodo) => reporte.consultar(ciclo, periodo) };
  return {
    reporte: { ...reporte, columnas: conColumnas(reporte.columnas) },
    consultar: async (ciclo, periodo) => {
      const d = await reporte.consultar(ciclo, periodo, filtro);
      return {
        ...d,
        parcial: true,
        ...(d.secciones ? { secciones: d.secciones.map((s) => ({ ...s, columnas: conColumnas(s.columnas) })) } : {}),
        notas: [
          `${filtro.texto}. Las cantidades y los porcentajes consideran solo a los alumnos y planteles de este filtro, no a todo el municipio.`,
          ...d.notas.map(renombrar),
        ],
      };
    },
  };
}
