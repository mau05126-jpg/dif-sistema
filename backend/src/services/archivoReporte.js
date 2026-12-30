import ExcelJS from 'exceljs';
import { TEMA } from './pdf/theme.js';
import { alineacion as alinear, cifrasClave, esConfidencial, esSiNo, esVacio, fechasLegibles, ISO_FECHA, lineaEmision, presentar, textoCelda } from './pdf/formato.js';

// Arma el archivo (PDF o XLSX) de un Reporte Oficial o de un listado nominal a partir
// de los datos que devuelve su consulta (services/reportesOficiales.js y
// services/listadosNominales.js).
// · PDF: services/pdf/ (tema único en theme.js + componentes reutilizables).
// · Excel: aquí, con los mismos colores, logos y textos del tema.
import { esHorizontal } from './pdf/generarPdf.js';
export { generarPdf } from './pdf/generarPdf.js';

const INSTITUCION = TEMA.institucion.difCompleto;
const PROGRAMA = TEMA.institucion.programa;
const LOGO_DIF = TEMA.logos.dif;
const ESCUDO_AYUNTAMIENTO = TEMA.logos.escudo;
const PROPORCION_DIF = TEMA.logos.proporcionDif;
const PROPORCION_ESCUDO = TEMA.logos.proporcionEscudo;

// El Excel se lee en pantalla: conserva su escala propia; colores y fuente salen del tema.
const ESTILO = {
  fuente: { excel: TEMA.fuente.excel },
  tamano: { titulo: 15, subtitulo: 10, texto: 8.5, nota: 7.5 },
  color: TEMA.color,
  logo: { alto: TEMA.logo.alto, altoDif: TEMA.logo.altoDif },
  vacio: TEMA.vacio, // guion en toda celda de datos vacía (texto o número)
  excel: { anchoMin: 6, anchoMax: 30, anchoHojaMin: 100 }, // anchos en caracteres
};
const argb = (hex) => `FF${hex.slice(1).toUpperCase()}`;
const alineacion = (c, i) => alinear(c, i, TEMA.columnasCentradas);

export const MIME_REPORTE = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// ───────────────────────────────────────────── EXCEL ─────────────────────────────────────────────

// Nombre corto de la hoja de Excel por referencia (Excel admite 31 caracteres).
const HOJAS = {
  'REP-PAD-01': 'Padrón por Plantel',
  'REP-GRD-02': 'Matrícula por Grado',
  'REP-NUT-03': 'Somatometría',
  'REP-LOC-04': 'Cobertura por Localidad',
  'REP-TUR-05': 'Matrícula por Turno',
  'REP-RUT-06': 'Cobertura por Ruta',
  'REP-ACT-07': 'Actividad por Plantel',
  'LST-BEN-01': 'Padrón Nominal',
  'LST-BUS-02': 'Búsqueda Avanzada',
  'LST-ESC-03': 'Catálogo de Planteles',
  'LST-ALU-04': 'Alumnos por Plantel',
};

// Nombre de hoja: sin caracteres prohibidos ([]:*?/\) y de 31 caracteres como máximo, cortado en palabra.
function nombreHoja(reporte) {
  const limpio = (HOJAS[reporte.ref] || reporte.titulo).replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (limpio.length <= 31) return limpio;
  const corte = limpio.slice(0, 31);
  return corte.slice(0, corte.lastIndexOf(' ') > 15 ? corte.lastIndexOf(' ') : 31).trim();
}

export async function generarXlsx(reporteOriginal, datosOriginales, meta) {
  const [reporte, datos] = presentar(reporteOriginal, datosOriginales); // mismas columnas que el PDF
  const E = ESTILO;
  const C = E.color;
  const libro = new ExcelJS.Workbook();
  libro.creator = meta.autor;
  libro.company = INSTITUCION;
  libro.title = reporte.titulo;
  libro.subject = meta.folio;
  libro.created = meta.fecha;

  const ncol = reporte.columnas.length;
  const margenPulg = 2 / 2.54; // 2 cm
  const hoja = libro.addWorksheet(nombreHoja(reporte), {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9, // A4, igual que el PDF
      orientation: esHorizontal(reporte.columnas.map((c) => ({ ...c, clave: c.titulo })), reporte.ref) ? 'landscape' : 'portrait', // misma regla que el PDF
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: margenPulg, right: margenPulg, top: margenPulg, bottom: margenPulg, header: 0.3, footer: 0.3 },
    },
    headerFooter: {
      ...(esConfidencial(reporte) ? { oddHeader: `&C&"Arial,Bold"&8${TEMA.confidencial}` } : {}),
      oddFooter: `&L&"Arial,Regular"&8${INSTITUCION} · ${reporte.ref} · Folio ${meta.folio}&R&"Arial,Regular"&8Página &P de &N`,
    },
  });

  const fuente = (tam, extra = {}) => ({ name: E.fuente.excel, size: tam, color: { argb: argb(C.texto) }, ...extra });
  const relleno = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(hex) } });
  const borde = (hex, estilo = 'thin') => ({ style: estilo, color: { argb: argb(hex) } });

  // Valor de celda: fechas AAAA-MM-DD → fecha real (dd/mm/aaaa); celda de datos vacía → guion.
  const valorExcel = (v, c) => {
    if (esVacio(v)) return E.vacio;
    if (typeof v === 'string' && ISO_FECHA.test(v)) {
      const [a, m, d] = v.split('-').map(Number);
      return new Date(Date.UTC(a, m - 1, d));
    }
    return typeof v === 'string' ? fechasLegibles(v) : v;
  };

  // Ancho de un texto en unidades de columna de Excel (≈ un dígito): las mayúsculas y
  // los dígitos de Arial ocupan más que el promedio, así la CURP y la CCT nunca se cortan.
  const medir = (s, negrita = false) =>
    [...s].reduce((suma, ch) => suma + (/[A-ZÁÉÍÓÚÑÜ]/.test(ch) ? 1.3 : /[0-9]/.test(ch) ? 1.1 : /\s/.test(ch) ? 0.55 : /[ilj.,:;'|!]/.test(ch) ? 0.5 : 1), 0) *
    (negrita ? 1.1 : 1);
  // Anchos ajustados al contenido real: la palabra más larga nunca se corta; el texto
  // largo se ajusta en varios renglones.
  const anchos = reporte.columnas.map((c, i) => {
    let palabra = Math.max(...c.titulo.split(/\s+/).map((p) => medir(p, true))) + 2;
    let largo = medir(c.titulo, true) * 0.6;
    for (const fila of [...datos.filas, datos.totales]) {
      const t = fila !== datos.totales && esVacio(fila[i]) ? E.vacio : textoCelda(fila[i], c.tipo);
      largo = Math.max(largo, medir(t));
      for (const p of t.split(/\s+/)) palabra = Math.max(palabra, medir(p) + 2);
    }
    // Identificadores de una sola palabra (CURP, CCT, fechas): 2 de holgura extra.
    const unaPalabra = datos.filas.every((f) => !/\s/.test(textoCelda(f[i], c.tipo)));
    return Math.round((Math.max(E.excel.anchoMin, palabra, Math.min(E.excel.anchoMax, largo + 2)) + (unaPalabra ? 2 : 0)) * 10) / 10;
  });
  // Ancho mínimo de la hoja para que los logos no tapen el encabezado centrado.
  const total = anchos.reduce((s, a) => s + a, 0);
  if (total < E.excel.anchoHojaMin) {
    const f = E.excel.anchoHojaMin / total;
    anchos.forEach((a, i) => (anchos[i] = Math.round(a * f * 10) / 10));
  }
  hoja.columns = anchos.map((width) => ({ width }));
  const ajusta = reporte.columnas.map((c, i) => datos.filas.some((f) => medir(textoCelda(f[i], c.tipo)) + 2 > anchos[i]));

  // ── Encabezado institucional (filas 1-3 bajo los logos) y datos de emisión ──
  const filaEncabezado = (texto, font, alto, alinear = 'center') => {
    const fila = hoja.addRow([texto]);
    hoja.mergeCells(fila.number, 1, fila.number, ncol);
    const celda = fila.getCell(1);
    celda.font = font;
    celda.alignment = { horizontal: alinear, vertical: 'middle', wrapText: true };
    fila.height = alto;
    return fila;
  };
  // Filas 1-3 (64 pt, más que los logos): Ayuntamiento, institución y programa. El escudo ya no
  // trae la leyenda rasterizada: el nombre del Ayuntamiento va aquí, una sola vez, como texto.
  filaEncabezado(TEMA.institucion.ayuntamiento, fuente(E.tamano.texto, { color: { argb: argb(C.secundario) } }), 20);
  filaEncabezado(INSTITUCION.toUpperCase(), fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(C.primario) } }), 22);
  filaEncabezado(`${PROGRAMA}`, fuente(E.tamano.texto, { color: { argb: argb(C.secundario) } }), 22);
  const titulo = filaEncabezado(reporte.titulo, fuente(E.tamano.titulo, { bold: true }), 26);
  titulo.getCell(1).border = { top: borde(C.primario, 'medium') };
  filaEncabezado(`Folio ${meta.folio}   ·   ${reporte.ref}`, fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(C.primario) } }), 17);
  filaEncabezado(lineaEmision(meta), fuente(E.tamano.subtitulo, { color: { argb: argb(C.secundario) } }), 17);
  if (meta.subtitulo) filaEncabezado(meta.subtitulo, fuente(E.tamano.subtitulo, { italic: true, color: { argb: argb(C.secundario) } }), 17);
  // Cifras clave y aviso: lo mismo que abre el PDF.
  const cifras = cifrasClave(reporte, datos);
  if (cifras.length) {
    const f = filaEncabezado(cifras.map(([etiqueta, valor]) => `${etiqueta}: ${valor}`).join('   ·   '), fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(C.primario) } }), 20);
    f.getCell(1).fill = relleno(C.primarioSuave);
  }
  if (esConfidencial(reporte)) filaEncabezado(TEMA.confidencial, fuente(E.tamano.texto, { bold: true, color: { argb: argb(C.primario) } }), 16);
  if (datos.principal) filaEncabezado(datos.principal, fuente(E.tamano.subtitulo, { bold: true }), 18);
  if (datos.aviso) {
    const f = filaEncabezado(datos.aviso, fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(TEMA.aviso.texto) } }), 30);
    f.getCell(1).fill = relleno(TEMA.aviso.fondo);
  }
  hoja.addRow([]).height = 8;

  // Logos sobre las filas 1-3: escudo a la izquierda, DIF a la derecha (2 cm de alto ≈ 76 px).
  // La posición va en EMU (unidad interna de Excel): las columnas fraccionarias de ExcelJS
  // no usan el ancho real de la columna y desplazarían el logo.
  const EMU_PX = 9525;
  const EMU_PT = 12700;
  const altoPx = Math.round((2 / 2.54) * 96);
  const pxCol = anchos.map((w) => Math.trunc(w * 7 + 5)); // ancho de cada columna en píxeles
  const escudo = libro.addImage({ filename: ESCUDO_AYUNTAMIENTO, extension: 'png' });
  const dif = libro.addImage({ filename: LOGO_DIF, extension: 'png' });
  const ancla = (col, px, bajar = 0) => ({ nativeCol: col, nativeColOff: Math.round(px * EMU_PX), nativeRow: 0, nativeRowOff: 3 * EMU_PT + Math.round(bajar * EMU_PX) });
  hoja.addImage(escudo, { tl: ancla(0, 4), ext: { width: Math.round(altoPx * PROPORCION_ESCUDO), height: altoPx }, editAs: 'oneCell' });
  const altoDifPx = Math.min(altoPx, Math.round(altoPx * (E.logo.altoDif / E.logo.alto))); // sin salirse de las filas 1-3
  const anchoDifPx = Math.round(altoDifPx * PROPORCION_DIF);
  let x = pxCol.reduce((s, w) => s + w, 0) - anchoDifPx - 4; // borde derecho alineado con la tabla
  let col = 0;
  while (col < ncol - 1 && x >= pxCol[col]) x -= pxCol[col++];
  hoja.addImage(dif, { tl: ancla(col, Math.max(0, x), (altoPx - altoDifPx) / 2), ext: { width: anchoDifPx, height: altoDifPx }, editAs: 'oneCell' });

  // ── Tabla (la principal y la de cada sección usan el mismo estilo) ──
  const formatoDe = (c, v) => (v instanceof Date ? 'dd/mm/yyyy' : c.tipo === 'numero' ? '#,##0' : c.tipo === 'porcentaje' ? '0.0%' : '@');
  const IND = TEMA.indicador;
  // Indicador de avance: solo el círculo lleva color; el texto va en negro.
  const conIndicador = (texto, color, bold = false) => ({
    richText: [{ text: '● ', font: fuente(E.tamano.subtitulo, { color: { argb: argb(color) } }) }, { text: texto, font: fuente(E.tamano.subtitulo, { bold }) }],
  });
  const tablaExcel = (h, columnas, filas, totales, envolver) => {
    const cab = h.addRow(columnas.map((c) => c.titulo));
    cab.height = 30;
    cab.eachCell((celda, n) => {
      const c = columnas[n - 1];
      celda.font = fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(C.blanco) } });
      celda.fill = relleno(C.primario);
      celda.alignment = { horizontal: alineacion(c, n - 1), vertical: 'middle', wrapText: true };
      celda.border = { left: borde(C.blanco), right: borde(C.blanco), bottom: borde(C.primario, 'medium') };
    });
    filas.forEach((valores, k) => {
      const fila = h.addRow(columnas.map((c, i) => valorExcel(valores[i], c)));
      columnas.forEach((c, i) => {
        const celda = fila.getCell(i + 1);
        const vacio = celda.value === E.vacio;
        celda.numFmt = vacio ? '@' : formatoDe(c, celda.value);
        const nivel = c.titulo === IND.columna ? IND.niveles[celda.value] : null;
        if (nivel) celda.value = conIndicador(celda.value, nivel);
        const color = (vacio ? C.secundario : esSiNo(celda.value) ? C.estado : null);
        celda.font = fuente(E.tamano.subtitulo, { ...(color ? { color: { argb: argb(color) } } : {}), });
        celda.alignment = { horizontal: esSiNo(celda.value) ? 'center' : alineacion(c, i), vertical: 'top', wrapText: envolver[i] };
        celda.border = { bottom: borde(C.lineaSuave) };
        if (k % 2 === 1) celda.fill = relleno(C.zebra);
      });
    });
    h.autoFilter = { from: { row: cab.number, column: 1 }, to: { row: cab.number + filas.length, column: columnas.length } };
    const tot = h.addRow(totales.map((v) => (esVacio(v) ? null : v)));
    tot.height = 20;
    columnas.forEach((c, i) => {
      const celda = tot.getCell(i + 1);
      const nivel = c.titulo === IND.columna ? IND.niveles[celda.value] : null;
      if (nivel) celda.value = conIndicador(celda.value, nivel, true);
      celda.numFmt = typeof celda.value === 'number' ? formatoDe(c, celda.value) : '@';
      celda.font = fuente(E.tamano.subtitulo, { bold: true });
      celda.fill = relleno(C.primarioSuave);
      celda.alignment = { horizontal: typeof celda.value === 'string' && !nivel ? 'left' : alineacion(c, i), vertical: 'middle' };
      celda.border = { top: borde(C.primario, 'medium'), bottom: borde(C.primario, 'medium') };
    });
    // Encabezado de la tabla congelado y repetido en cada página impresa.
    h.views = [{ state: 'frozen', ySplit: cab.number, xSplit: 0, topLeftCell: `A${cab.number + 1}`, showGridLines: false }];
    h.pageSetup.printTitlesRow = `${cab.number}:${cab.number}`;
    return cab;
  };
  tablaExcel(hoja, reporte.columnas, datos.filas, datos.totales, ajusta);

  if (datos.notas.length) {
    hoja.addRow([]).height = 8;
    const t = hoja.addRow(['NOTAS']);
    t.getCell(1).font = fuente(E.tamano.texto, { bold: true, color: { argb: argb(C.primario) } });
    const anchoTotal = anchos.reduce((s, a) => s + a, 0);
    for (const nota of datos.notas) {
      const f = filaEncabezado(`•  ${nota}`, fuente(E.tamano.texto, { italic: true, color: { argb: argb(C.secundario) } }), 14, 'left');
      f.height = 14 * Math.max(1, Math.ceil((nota.length + 3) / (anchoTotal * 1.1)));
    }
  }

  // Secciones adicionales (desgloses): una hoja cada una, con título, folio y su tabla.
  for (const sec of datos.secciones || []) {
    const cols = sec.columnas;
    const h = libro.addWorksheet(String(sec.hoja || sec.titulo).slice(0, 31), {
      views: [{ showGridLines: false }],
      pageSetup: {
        ...hoja.pageSetup,
        orientation: esHorizontal(cols.map((c) => ({ ...c, clave: c.titulo }))) ? 'landscape' : 'portrait',
        printTitlesRow: undefined,
      },
      headerFooter: { oddFooter: hoja.headerFooter.oddFooter },
    });
    const anchosSec = cols.map((c, i) => {
      let w = Math.max(...c.titulo.split(/\s+/).map((p) => medir(p, true))) + 2;
      for (const f of [...sec.filas, sec.totales]) w = Math.max(w, Math.min(E.excel.anchoMax, medir(textoCelda(f[i], c.tipo)) + 2));
      return Math.round(Math.max(E.excel.anchoMin, w) * 10) / 10;
    });
    h.columns = anchosSec.map((width) => ({ width }));
    const enc = (texto, font, alto) => {
      const f = h.addRow([texto]);
      h.mergeCells(f.number, 1, f.number, cols.length);
      f.getCell(1).font = font;
      f.getCell(1).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      f.height = alto;
    };
    enc(reporte.titulo, fuente(E.tamano.titulo, { bold: true }), 24);
    enc(sec.titulo, fuente(E.tamano.subtitulo, { bold: true, color: { argb: argb(C.primario) } }), 18);
    enc(`Folio ${meta.folio}   ·   ${reporte.ref}`, fuente(E.tamano.subtitulo, { color: { argb: argb(C.secundario) } }), 16);
    h.addRow([]).height = 6;
    const envolver = cols.map((c, i) => sec.filas.some((f) => medir(textoCelda(f[i], c.tipo)) + 2 > anchosSec[i]));
    tablaExcel(h, cols, sec.filas, sec.totales, envolver);
  }

  return Buffer.from(await libro.xlsx.writeBuffer());
}
