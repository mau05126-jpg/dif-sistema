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
