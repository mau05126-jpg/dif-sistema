// Ciclo escolar con el formato del Diccionario de Datos: "AAAA-AAAA" (p. ej. 2026-2027).
// El calendario de la SEP inicia en agosto: de agosto a diciembre corresponde al
// ciclo que empieza ese año; de enero a julio, al que empezó el año anterior.
// Misma regla que el relleno de la migración en db/database.js.

export const MES_INICIO_CICLO = 8; // agosto

export function cicloEscolarDe(fecha = new Date()) {
  const anio = fecha.getFullYear();
  const inicio = fecha.getMonth() + 1 >= MES_INICIO_CICLO ? anio : anio - 1;
  return `${inicio}-${inicio + 1}`;
}

// Ciclos anteriores al vigente en los que todavía se pueden capturar expedientes
// rezagados. Es la misma lista que ofrece "Seleccionar Ciclo Histórico".
export const CICLOS_HISTORICOS = 2;

/** Ciclos históricos admitidos, del más reciente al más antiguo (sin el vigente). */
export function ciclosHistoricos(hoy = new Date()) {
  const inicio = Number(cicloEscolarDe(hoy).slice(0, 4));
  return Array.from({ length: CICLOS_HISTORICOS }, (_, i) => `${inicio - 1 - i}-${inicio - i}`);
}

/**
 * Valida el ciclo de un registro o carga NUEVA. Sin valor, se asigna el ciclo
 * vigente. Solo se admite el vigente o uno de los ciclos históricos (expedientes
 * rezagados); los documentos ya guardados de ciclos más antiguos no se tocan.
 */
export function validarCiclo(valor, hoy = new Date()) {
  const vigente = cicloEscolarDe(hoy);
  const ciclo = String(valor || '').trim() || vigente;
  const m = ciclo.match(/^(\d{4})-(\d{4})$/);
  if (!m) return { error: 'ciclo_escolar: formato AAAA-AAAA (p. ej. 2026-2027)' };
  if (Number(m[2]) !== Number(m[1]) + 1) return { error: 'ciclo_escolar: los años deben ser consecutivos' };
  const historicos = ciclosHistoricos(hoy);
  if (ciclo !== vigente && !historicos.includes(ciclo)) {
    return { error: `ciclo_escolar: solo se admite el ciclo vigente (${vigente}) o uno histórico (${historicos.join(', ')})` };
  }
  return { ciclo };
}

// ---- Periodo (rango de fechas) para reportes ----

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Fecha AAAA-MM-DD que existe en el calendario. */
function fechaIsoValida(valor) {
  const m = ISO.exec(valor);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Primer y último día de un ciclo escolar "AAAA-AAAA" (1 de agosto – 31 de julio). */
export function rangoDeCiclo(ciclo) {
  const [inicio, fin] = ciclo.split('-');
  return { inicio: `${inicio}-08-01`, fin: `${fin}-07-31` };
}

/**
 * Periodo opcional de un reporte: fecha_inicio y fecha_fin (AAAA-MM-DD, ambas
 * incluidas). Sin ninguna de las dos → { periodo: null } (todo el ciclo). Si llega
 * solo una, la otra se completa con el inicio o el fin del ciclo consultado.
 */
export function validarPeriodo(fechaInicio, fechaFin, ciclo) {
  const inicio = String(fechaInicio || '').trim();
  const fin = String(fechaFin || '').trim();
  if (!inicio && !fin) return { periodo: null };
  for (const [campo, valor] of [['fecha_inicio', inicio], ['fecha_fin', fin]]) {
    if (valor && !fechaIsoValida(valor)) return { error: `${campo}: use una fecha válida AAAA-MM-DD` };
  }
  const rango = rangoDeCiclo(ciclo);
  const periodo = { inicio: inicio || rango.inicio, fin: fin || rango.fin };
  if (periodo.inicio > periodo.fin) return { error: 'fecha_inicio: debe ser anterior o igual a fecha_fin' };
  if (periodo.inicio < '2000-01-01' || periodo.fin > '2100-12-31') return { error: 'fecha_inicio: periodo fuera de rango' };
  return { periodo };
}
