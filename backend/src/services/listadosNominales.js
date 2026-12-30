import { ESTADOS, ETIQUETAS_ESTADO, estadosDelFiltro } from './estadoRegistro.js';
import { hashBusqueda } from '../utils/cifrado.js';
import { contar } from './pdf/formato.js';

// Listados nominales exportables a PDF / XLSX (Nov S2-S3). Cada uno se emite con
// folio, SHA-256 y auditoría (services/emisionReportes.js) y queda en el histórico
// de Reportes Oficiales con su `tipo`.

const texto = (titulo, ancho) => ({ titulo, tipo: 'texto', ancho });
const numero = (titulo, ancho) => ({ titulo, tipo: 'numero', ancho });

export const LISTADOS = {
  beneficiarios: {
    tipo: 'listado_beneficiarios',
    prefijo: 'LST-BEN',
    ref: 'LST-BEN-01',
    titulo: 'Padrón Nominal de Beneficiarios',
    horizontal: true,
    columnas: [
      texto('CURP', 17), texto('Nombre del alumno', 26), texto('CCT', 11), texto('Escuela', 22), texto('Turno', 9),
      texto('Ruta', 7), texto('Grado', 5), texto('Grupo', 5), texto('Tutor', 22), texto('Estado de registro', 14),
    ],
  },
  busqueda: {
    tipo: 'listado_busqueda',
    prefijo: 'LST-BUS',
    ref: 'LST-BUS-02',
    titulo: 'Búsqueda Avanzada del Padrón',
    horizontal: true,
    columnas: [
      texto('CURP', 16), texto('Nombre del alumno', 22), texto('CCT', 10), texto('Escuela', 18), texto('Nivel', 8),
      texto('Turno', 8), texto('Localidad', 14), texto('Ruta', 6), texto('Gdo/Gpo', 6), texto('Peso', 5), texto('Talla', 5),
      texto('IMC', 5), texto('Estado', 12), texto('Expediente', 9),
    ],
  },
  escuelas: {
    tipo: 'listado_escuelas',
    prefijo: 'LST-ESC',
    ref: 'LST-ESC-03',
    titulo: 'Catálogo de Planteles Educativos (CCT)',
    horizontal: true,
    columnas: [
      texto('CCT', 11), texto('Escuela', 28), texto('Localidad', 20), texto('Ruta', 8), texto('Nivel', 10), texto('Turno', 11),
      texto('Sostenimiento', 11), texto('Marginación', 10), numero('Alumnos activos', 9), numero('Evidencias', 9),
    ],
  },
  alumnosPlantel: {
    tipo: 'listado_alumnos_plantel',
    prefijo: 'LST-ALU',
    ref: 'LST-ALU-04',
    titulo: 'Lista Nominal de Alumnos por Plantel',
    horizontal: true,
    columnas: [
      numero('No.', 5), texto('CURP', 17), texto('Nombre del alumno', 30), texto('Grado', 6), texto('Grupo', 6),
      texto('Estado de registro', 15), texto('Expediente', 9), texto('Fecha de entrega', 11),
    ],
  },
};

export const TITULOS_LISTADOS = Object.fromEntries(Object.values(LISTADOS).map((l) => [l.tipo, l.titulo]));

export const nombreCompleto = (b) => [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');

/** Totales estándar de un listado: "TOTAL" + "N registros" y celdas vacías. */
export function totalesListado(columnas, n, etiqueta = 'alumnos') {
  return columnas.map((_, i) => (i === 0 ? 'TOTAL' : i === 1 ? contar(n, etiqueta) : ''));
}

// ---- Filtros del listado de Beneficiarios (GET /api/beneficiarios y su exportación) ----
//   q         nombre(s), apellidos, CCT o nombre de escuela por palabras; CURP completa por hash
//   cct       clave del plantel
//   grado     1–6
//   estado    activo (por omisión) | inactivo | all
//   registro  preregistro | registro_completo (incluye documentacion_entregada) | documentacion_entregada | baja
export function filtrosBeneficiarios(p = {}) {
  const where = [];
  const params = [];
  const estado = String(p.estado || 'activo');
  if (estado === 'inactivo') where.push('b.activo = 0');
  else if (estado !== 'all' && estado !== 'todos') where.push('b.activo = 1');
  if (ESTADOS.includes(p.registro)) {
    where.push('b.estado_registro IN (?)');
    params.push(estadosDelFiltro(p.registro));
  }
  const cct = String(p.cct || '').trim().toUpperCase();
  if (cct && cct !== 'ALL') {
    where.push('b.escuela_cct = ?');
    params.push(cct);
  }
  const grado = String(p.grado || '').trim();
  if (/^\d{1,2}$/.test(grado)) {
    where.push('b.grado = ?');
    params.push(grado);
  }
  // Cada palabra debe aparecer en algún campo, en cualquier orden; el cotejamiento
  // utf8mb4_0900_ai_ci ignora mayúsculas y acentos. La CURP (cifrada) se encuentra
  // solo completa, por su índice curp_hash. Primero los que coinciden por su propio
  // nombre o CURP; después los que coinciden por escuela.
  const palabras = String(p.q || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const campos = "CONCAT_WS(' ', b.nombre, b.apellido_paterno, b.apellido_materno, b.escuela_cct, b.escuela_nombre)";
  const delAlumno = "CONCAT_WS(' ', b.nombre, b.apellido_paterno, b.apellido_materno)";
  const condiciones = palabras.map((w) => [`%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, hashBusqueda(w)]);
  for (const c of condiciones) {
    where.push(`(${campos} LIKE ? OR b.curp_hash = ?)`);
    params.push(...c);
  }
  const orden = palabras.length
    ? `(${palabras.map(() => `(${delAlumno} LIKE ? OR b.curp_hash = ?)`).join(' AND ')}) DESC, b.creado_en DESC, b.id DESC`
    : 'b.creado_en DESC, b.id DESC';
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params, orden, paramsOrden: condiciones.flat() };
}

/** Texto legible de los filtros aplicados (va impreso en el archivo exportado). */
export function describirFiltros(pares) {
  const activos = pares.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '' && v !== 'all');
  return activos.length ? `Filtros: ${activos.map(([k, v]) => `${k}: ${v}`).join(' · ')}` : 'Sin filtros: padrón completo';
}

export const etiquetaEstado = (e) => ETIQUETAS_ESTADO[e] || e || '';
