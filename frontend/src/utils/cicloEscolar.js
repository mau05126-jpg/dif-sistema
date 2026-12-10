// Ciclo escolar vigente "AAAA-AAAA", con la misma regla que el backend
// (backend/src/utils/cicloEscolar.js): el calendario de la SEP empieza en agosto.
// De agosto a diciembre corresponde al ciclo que inicia ese año; de enero a julio,
// al que inició el año anterior. Así el texto de las pantallas no queda fijo en el
// código y cambia solo cada agosto.
const MES_INICIO_CICLO = 8; // agosto

export function cicloEscolarActual(fecha = new Date()) {
  const anio = fecha.getFullYear();
  const inicio = fecha.getMonth() + 1 >= MES_INICIO_CICLO ? anio : anio - 1;
  return `${inicio}-${inicio + 1}`;
}
