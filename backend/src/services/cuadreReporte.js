// Cuadre numérico de los reportes: redondeo de porcentajes por mayor residuo y
// validación de que el detalle suma lo que declaran los totales. Si un reporte no
// cuadra, la emisión se cancela (no se genera PDF ni Excel, ni folio, ni auditoría).

const UNIDADES = 1000; // porcentajes con un decimal: 100.0% = 1000 décimas
// Columnas de reparto: sus renglones son partes de un todo y deben sumar 100.0%. Otras
// columnas de porcentaje (p. ej. "% con expediente") son tasas por renglón y no se suman.
export const COLUMNAS_REPARTO = new Set(['% del padrón', '% del total', '% de evaluados']);

/**
 * Reparte cantidades en fracciones (0–1) redondeadas a décimas de punto porcentual que
 * suman exactamente 1 (método del mayor residuo). Con total 0 devuelve ceros.
 */
export function repartirFracciones(cantidades, total = cantidades.reduce((s, v) => s + v, 0)) {
  if (!total) return cantidades.map(() => 0);
  const exactos = cantidades.map((v) => (v / total) * UNIDADES);
  const base = exactos.map(Math.floor);
  let faltan = UNIDADES - base.reduce((s, v) => s + v, 0);
  // Solo si las cantidades suman el total se reparte el sobrante (si no, no es un 100%).
  if (cantidades.reduce((s, v) => s + v, 0) !== total) return exactos.map((v) => Math.round(v) / UNIDADES);
  const orden = exactos.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of orden) {
    if (faltan <= 0) break;
    base[i] += 1;
    faltan -= 1;
  }
  return base.map((v) => v / UNIDADES);
}

const errorCuadre = (reporte, detalle) =>
  Object.assign(new Error(`El reporte ${reporte.ref} no cuadra: ${detalle}. No se generó el archivo.`), { status: 409 });

/**
 * Valida un reporte antes de generar el archivo:
 * · cada columna numérica con total numérico: la suma del detalle es igual al total;
 * · cada columna de reparto ("% del padrón", "% de evaluados"): el detalle suma 100.0%;
 * · si el reporte declara `base` (padrón al corte), su columna de alumnos suma esa base;
 * · la columna "No." (si existe) es consecutiva desde 1, sin huecos ni repetidos.
 * Lanza un error 409 si algo no cuadra.
 */
export function validarCuadre(reporte, datos) {
  const { columnas } = reporte;
  const { filas, totales = [] } = datos;
  columnas.forEach((c, i) => {
    const total = totales[i];
    if (typeof total !== 'number') return;
    const valores = filas.map((f) => f[i]).filter((v) => typeof v === 'number');
    if (c.tipo === 'numero') {
      const suma = valores.reduce((s, v) => s + v, 0);
      if (suma !== total) throw errorCuadre(reporte, `la columna "${c.titulo}" suma ${suma} y el total declara ${total}`);
    } else if (c.tipo === 'porcentaje' && COLUMNAS_REPARTO.has(c.titulo) && total === 1 && valores.length) {
      const decimas = valores.reduce((s, v) => s + Math.round(v * UNIDADES), 0);
      if (decimas !== UNIDADES) throw errorCuadre(reporte, `la columna "${c.titulo}" suma ${(decimas / 10).toFixed(1)}% en lugar de 100.0%`);
    }
  });
  if (datos.base) {
    const i = columnas.findIndex((c) => c.titulo === datos.base.columna);
    const suma = filas.reduce((s, f) => s + (typeof f[i] === 'number' ? f[i] : 0), 0);
    if (i < 0 || suma !== datos.base.alumnos) {
      throw errorCuadre(reporte, `el detalle suma ${suma} alumnos y el padrón al corte tiene ${datos.base.alumnos}`);
    }
  }
  // Secciones adicionales (desgloses): cada una cuadra por sí misma y con sus controles.
  for (const sec of datos.secciones || []) {
    const sub = { ref: `${reporte.ref} (${sec.titulo})`, columnas: sec.columnas };
    validarCuadre(sub, { filas: sec.filas, totales: sec.totales });
    for (const { columna, valor } of sec.controles || []) {
      const i = sec.columnas.findIndex((c) => c.titulo === columna);
      const suma = sec.filas.reduce((s, f) => s + (typeof f[i] === 'number' ? f[i] : 0), 0);
      if (i < 0 || suma !== valor) throw errorCuadre(sub, `la columna "${columna}" suma ${suma} y el informe declara ${valor}`);
    }
  }
  const iNo = columnas.findIndex((c) => c.titulo === 'No.');
  if (iNo >= 0) {
    filas.forEach((f, k) => {
      if (f[iNo] !== k + 1) throw errorCuadre(reporte, `la numeración "No." se interrumpe en el renglón ${k + 1} (dice ${f[iNo]})`);
    });
  }
}
