import QRCode from 'qrcode';
import { TEMA as T } from './theme.js';
import { alineacion, emisor, esSiNo, esVacio, fechaHoraCorta, textoCelda, textoPeriodo, textoSeguro as S } from './formato.js';

// Componentes del PDF. Cada uno recibe `ctx` = { doc, izq, ancho, reporte, meta, limite() }
// y dibuja con los valores de theme.js; ninguno define colores, tamaños ni márgenes propios.

const C = T.color;

const fuente = (doc, tipo, tam, color = C.texto) => doc.font(T.fuente[tipo]).fontSize(tam).fillColor(color);
const linea = (ctx, y, color, grosor) =>
  ctx.doc.moveTo(ctx.izq, y).lineTo(ctx.izq + ctx.ancho, y).lineWidth(grosor).strokeColor(color).stroke();

// Recorta un texto a `maxLineas` renglones dentro de `ancho`; si excede, termina en "…".
function recortar(doc, texto, ancho, maxLineas) {
  const max = doc.heightOfString('Ag', { width: ancho }) * maxLineas + 0.5;
  if (doc.heightOfString(texto, { width: ancho }) <= max) return texto;
  let lo = 0;
  let hi = texto.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (doc.heightOfString(`${texto.slice(0, mid).trimEnd()}…`, { width: ancho }) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${texto.slice(0, lo).trimEnd()}…`;
}

// Insignia: fondo de color y contorno con patrón propio (sólido, guiones o puntos), para que
// se distinga también impresa en blanco y negro.
const PATRONES = { solido: null, guiones: [2.2, 1.4], puntos: [0.5, 1.3] };
function insignia(doc, x, y, w, h, e, radio = 3) {
  doc.roundedRect(x, y, w, h, radio).fill(e.fondo);
  const patron = PATRONES[e.patron];
  doc.save();
  if (patron) doc.dash(patron[0], { space: patron[1] });
  doc.roundedRect(x, y, w, h, radio).lineWidth(patron ? 0.9 : 0.8).lineCap(e.patron === 'puntos' ? 'round' : 'butt').strokeColor(e.borde).stroke();
  doc.restore();
}

// ───────────── Marca de agua (datos de prueba) ─────────────
export function PdfWatermark(ctx) {
  const { doc } = ctx;
  const { width: w, height: h } = doc.page;
  const margen = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  doc.save();
  const angulo = Math.atan2(h, w);
  doc.rotate((-angulo * 180) / Math.PI, { origin: [w / 2, h / 2] });
  doc.fillOpacity(0.1);
  // Un solo renglón sobre la diagonal: el tamaño baja si no cabe (hoja vertical).
  const diagonal = Math.hypot(w, h) * 0.75;
  doc.font(T.fuente.negrita).fontSize(T.tamano.marcaAgua);
  const tam = Math.min(T.tamano.marcaAgua, (T.tamano.marcaAgua * diagonal) / doc.widthOfString(T.marcaAgua));
  fuente(doc, 'negrita', tam, C.secundario).text(T.marcaAgua, (w - diagonal) / 2, h / 2 - tam / 2, {
    width: diagonal,
    align: 'center',
    lineBreak: false,
  });
  doc.restore();
  doc.page.margins.bottom = margen;
}

// ───────────── Marco de la hoja (todas las páginas) ─────────────
export function PdfFrame(ctx) {
  const { doc } = ctx;
  const d = T.pagina.marco;
  doc.rect(d, d, doc.page.width - 2 * d, doc.page.height - 2 * d).lineWidth(T.borde.marco.grosor).strokeColor(T.borde.marco.color).stroke();
}

// ───────────── Encabezado compacto (páginas 2 en adelante): una sola línea ─────────────
// "Título · Corte: dd/mm/aaaa, hh:mm h · Folio … · Página X de Y". Ocupa T.compacto.alto.
export function PdfCompactHeader(ctx, pagina, total) {
  const { doc, izq, ancho, reporte, meta } = ctx;
  const y0 = T.pagina.margen.superior;
  doc.rect(izq, y0, ancho, T.linea.franja).fill(C.primario);
  const resto = S(`   ·   Corte: ${fechaHoraCorta(meta.fecha)}   ·   Folio ${meta.folio}   ·   Página ${pagina} de ${total}`);
  const yT = y0 + T.linea.franja + 6;
  doc.font(T.fuente.normal).fontSize(T.tamano.texto);
  const wResto = doc.widthOfString(resto);
  doc.font(T.fuente.negrita).fontSize(T.tamano.texto);
  const titulo = recortar(doc, S(reporte.titulo), ancho - wResto - 2, 1);
  fuente(doc, 'negrita', T.tamano.texto, C.primario).text(titulo, izq, yT, { lineBreak: false, continued: true });
  fuente(doc, 'normal', T.tamano.texto, C.secundario).text(resto, { lineBreak: false });
  linea(ctx, y0 + T.compacto.alto - 6, C.lineaSuave, T.linea.regla);
  doc.x = izq;
}

// ───────────── Encabezado completo (página 1) ─────────────
export function PdfHeader(ctx) {
  const { doc, izq, ancho, reporte, meta } = ctx;
  const y0 = T.pagina.margen.superior;
  doc.rect(izq, y0, ancho, T.linea.franja).fill(C.primario);

  // Escudo a la izquierda, DIF a la derecha (centrado en vertical: mismo peso visual).
  const yL = y0 + T.linea.franja + T.espacio.xs + 1;
  const alto = T.logo.alto;
  const anchoEsc = alto * T.logos.proporcionEscudo;
  const anchoDif = T.logo.altoDif * T.logos.proporcionDif;
  // Esquina superior derecha: QR del folio; el logo DIF va a su izquierda.
  const ladoQr = T.qr.lado;
  const anchoDer = anchoDif + T.qr.separacion + ladoQr;
  doc.image(T.logos.escudo, izq, yL, { height: alto });
  doc.image(T.logos.dif, izq + ancho - anchoDer, yL + (alto - T.logo.altoDif) / 2, { height: T.logo.altoDif });
  qrFolio(doc, meta.folio, izq + ancho - ladoQr, yL + (alto - ladoQr) / 2, ladoQr);

  // Bloque institucional centrado en la hoja (mismo espacio libre a ambos lados).
  const libre = Math.max(anchoEsc, anchoDer) + T.espacio.m;
  const xC = izq + libre;
  const wC = ancho - 2 * libre;
  const renglones = [
    [T.institucion.ayuntamiento, 'normal', T.tamano.texto, C.secundario, 0],
    [T.institucion.dif.toUpperCase(), 'negrita', T.tamano.institucion, C.primario, 0.8],
    [`${T.institucion.programa} · Ciclo escolar ${meta.ciclo}`, 'normal', T.tamano.texto, C.secundario, 0],
  ];
  const sep = T.espacio.xs;
  const altoBloque = renglones.reduce((s, r) => s + r[2] * 1.16, 0) + sep * (renglones.length - 1);
  let y = yL + (alto - altoBloque) / 2;
  for (const [texto, tipo, tam, color, espaciado] of renglones) {
    // Texto completo: si no cabe en el ancho, se reduce el tamaño (nunca "…").
    doc.font(T.fuente[tipo]).fontSize(tam);
    const w = doc.widthOfString(S(texto), { characterSpacing: espaciado });
    const ajustado = w > wC ? (tam * wC) / w : tam;
    fuente(doc, tipo, ajustado, color).text(S(texto), xC, y + (tam - ajustado) / 2, { width: wC, align: 'center', characterSpacing: espaciado, lineBreak: false });
    y += tam * 1.16 + sep;
  }

  const yRegla = yL + alto + T.espacio.s;
  linea(ctx, yRegla, C.lineaSuave, T.linea.regla);

  // Folio en un recuadro a la derecha; el título, centrado en la hoja, no se desplaza.
  const yT = yRegla + T.espacio.m;
  const F = T.folio;
  const xF = izq + ancho - F.ancho;
  doc.roundedRect(xF, yT, F.ancho, F.alto, 3).lineWidth(T.linea.regla).strokeColor(C.linea).stroke();
  doc.rect(xF, yT + 3, 2, F.alto - 6).fill(C.primario);
  // Jerarquía: el folio (12 pt, negrita) domina; "FOLIO" y el formato van pequeños y en gris.
  fuente(doc, 'normal', T.tamano.nota - 1, C.secundario).text('FOLIO', xF + 9, yT + 4, { width: F.ancho - 14, characterSpacing: 0.8, lineBreak: false });
  fuente(doc, 'negrita', T.tamano.institucion, C.texto).text(S(meta.folio), xF + 9, yT + 13, { width: F.ancho - 14, lineBreak: false });
  fuente(doc, 'normal', T.tamano.nota, C.secundario).text(`Formato ${S(reporte.ref)}`, xF + 9, yT + 29, { width: F.ancho - 14, lineBreak: false });

  const xTit = izq + F.ancho + T.espacio.m;
  const wTit = ancho - 2 * (F.ancho + T.espacio.m);
  fuente(doc, 'negrita', T.tamano.titulo, C.texto).text(S(reporte.titulo), xTit, yT, { width: wTit, align: 'center' });

  // Corte, emisor, periodo y filtros. Espacios no separables dentro de cada dato: si la línea
  // no cabe, se corta entre datos y no a media frase.
  const emision = [textoPeriodo(meta), `Corte: ${fechaHoraCorta(meta.fecha)}`, `Emitió: ${emisor(meta)}`]
    .filter(Boolean)
    .map((t) => S(t).replace(/ /g, ' '))
    .join('   ·   ');
  const filtros = meta.subtitulo ? S(meta.subtitulo) : '';
  doc.font(T.fuente.normal).fontSize(T.tamano.subtitulo);
  const cabeJunto = [emision, filtros].every((t) => doc.widthOfString(t) <= wTit);
  const [xD, wD] = cabeJunto ? [xTit, wTit] : [izq, ancho];
  const yD = cabeJunto ? doc.y + T.espacio.xs : Math.max(doc.y, yT + F.alto) + T.espacio.s;
  fuente(doc, 'normal', T.tamano.subtitulo, C.secundario).text(emision, xD, yD, { width: wD, align: 'center' });
  if (filtros) fuente(doc, 'cursiva', T.tamano.subtitulo, C.secundario).text(filtros, xD, doc.y + 1, { width: wD, align: 'center' });
  doc.x = izq;
  doc.y = Math.max(doc.y, yT + F.alto) + T.espacio.m;
}

// ───────────── Pie: sistema, formato, folio y "Página X de Y" ─────────────
export function PdfFooter(ctx, pagina, total) {
  const { doc, izq, ancho, reporte, meta } = ctx;
  const margen = doc.page.margins.bottom;
  doc.page.margins.bottom = 0; // escribir dentro del margen sin que pdfkit abra otra página
  // Dentro del marco: entre el área de contenido y el relleno inferior.
  const base = doc.page.height - T.pagina.margen.inferior;
  const y = base + T.pagina.pie.alto - T.tamano.nota - 1;
  linea(ctx, base + 2, C.linea, T.linea.regla);
  // Renglón 1: el padrón al corte (misma base en todos los reportes) y el total de este.
  const cifras = [
    typeof meta.padronTotal === 'number' ? `Padrón total al corte: ${meta.padronTotal.toLocaleString('es-MX')} alumnos` : null,
    `Total de este reporte: ${ctx.totalReporte}`,
  ].filter(Boolean).join('   ·   ');
  fuente(doc, 'negrita', T.tamano.nota, C.estado).text(S(cifras), izq, base + 6, { width: ancho, lineBreak: false });
  fuente(doc, 'normal', T.tamano.nota, C.secundario);
  doc.text(S(`${T.institucion.difCompleto} · Formato ${reporte.ref} · Folio ${meta.folio}`), izq, y, { width: ancho - 80, lineBreak: false });
  doc.text(`Página ${pagina} de ${total}`, izq, y, { width: ancho, align: 'right', lineBreak: false });
  doc.page.margins.bottom = margen;
}

// ───────────── Contador: "Mostrando N–M de TOTAL · Acumulado: M" ─────────────
export function PdfPageCounter(ctx, rango, total) {
  const { doc, izq, ancho } = ctx;
  const n = (v) => v.toLocaleString('es-MX');
  if (!rango.desde) return; // página sin renglones de la tabla: sin contador
  // Siempre en una línea: si no cabe, baja un punto; si aún no, "Acum.".
  const opciones = [
    [`Mostrando ${n(rango.desde)}–${n(rango.hasta)} de ${n(total)}   ·   Acumulado: ${n(rango.hasta)}`, T.tamano.nota],
    [`Mostrando ${n(rango.desde)}–${n(rango.hasta)} de ${n(total)} · Acumulado: ${n(rango.hasta)}`, T.tamano.nota - 1],
    [`Mostrando ${n(rango.desde)}–${n(rango.hasta)} de ${n(total)} · Acum. ${n(rango.hasta)}`, T.tamano.nota - 1],
  ];
  const [texto, tam] = opciones.find(([t, z]) => doc.font(T.fuente.normal).fontSize(z).widthOfString(t) <= ancho) || opciones[2];
  fuente(doc, 'normal', tam, C.secundario).text(texto, izq, ctx.limite() + 2, { width: ancho, align: 'right', lineBreak: false });
}

// ───────────── Tabla ─────────────
// `vista` = { columnas: [{ titulo, clave, tipo, mm? }], filas }. `clave` es el nombre de la
// columna de datos (decide alineación, monoespaciado, insignias y límite de renglones).
export function PdfTable(ctx, vista) {
  const { doc, izq, ancho } = ctx;
  const cols = vista.columnas;
  const tam = T.tamano.texto;
  const rx = T.celda.rellenoX;
  const ry = T.celda.rellenoY;
  const esMono = (c) => T.columnasMono.has(c.clave);
  const alinear = (c, i) => alineacion({ titulo: c.clave, tipo: c.tipo }, i, T.columnasCentradas);

  const contenido = (c, v) => {
    if (esVacio(v)) return { tipo: 'vacio', texto: T.vacio };
    const texto = S(textoCelda(v, c.tipo));
    if (texto === '') return { tipo: 'vacio', texto: T.vacio };
    if (c.clave === T.columnaEstado) return { tipo: 'insignia', texto, estilo: T.insignias[texto] || T.insignias.otro };
    if (c.clave === T.indicador.columna && T.indicador.niveles[texto]) return { tipo: 'indicador', texto, color: T.indicador.niveles[texto] };
    return { tipo: 'texto', texto };
  };

  // ── Anchos ──
  // Mínimo de cada columna: su palabra más ancha (una CURP, una CCT o "Vespertino" nunca se
  // parten). Natural: el texto completo en un renglón.
  const pad = 2 * rx + 1;
  const minimos = [];
  const naturales = cols.map((c, i) => {
    doc.font(T.fuente.negrita).fontSize(T.tamano.encabezadoTabla);
    let minimo = Math.max(...c.titulo.split(/\s+/).map((p) => doc.widthOfString(p)));
    let natural = doc.widthOfString(c.titulo) * 0.6; // el encabezado admite 2 renglones
    for (const fila of vista.filas) {
      const k = contenido(c, fila[i]);
      if (k.tipo === 'vacio') continue; // "Sin dato" usa toda la celda y puede ir en 2 renglones
      if (k.tipo === 'insignia') doc.font(T.fuente.negrita).fontSize(T.tamano.nota);
      else if (k.tipo === 'indicador') doc.font(T.fuente.negrita).fontSize(tam);
      else doc.font(esMono(c) ? T.fuente.mono : T.fuente.normal).fontSize(tam);
      const extra = k.tipo === 'insignia' ? 6 : k.tipo === 'indicador' ? T.indicador.diametro + 4 : 0;
      natural = Math.max(natural, doc.widthOfString(k.texto) + extra);
      for (const p of k.texto.split(/\s+/)) minimo = Math.max(minimo, doc.widthOfString(p) + extra);
    }
    minimos[i] = Math.min(minimo + pad, ancho * 0.3);
    return Math.max(minimos[i], Math.min(natural + pad, ancho * 0.32));
  });
  const anchos = (() => {
    if (cols.every((c) => c.mm)) {
      // Anchos del tema (mm), escalados al ancho útil. Si alguno queda por debajo de su
      // mínimo, se amplía y la diferencia sale de las columnas de texto largo (2 renglones).
      const suma = cols.reduce((s, c) => s + c.mm, 0);
      const a = cols.map((c, i) => Math.max((c.mm / suma) * ancho, minimos[i]));
      const flex = cols.map((c) => T.columnasLimitadas.has(c.clave));
      const exceso = a.reduce((s, v) => s + v, 0) - ancho;
      const holgura = a.reduce((s, v, i) => s + (flex[i] ? v - minimos[i] : 0), 0);
      return a.map((v, i) => (flex[i] && exceso > 0 ? v - exceso * ((v - minimos[i]) / holgura) : v));
    }
    const sumaMin = minimos.reduce((s, v) => s + v, 0);
    const sumaNat = naturales.reduce((s, v) => s + v, 0);
    if (sumaNat <= ancho) return naturales.map((v) => v + (ancho - sumaNat) / naturales.length);
    if (sumaMin <= ancho) {
      const hueco = sumaNat - sumaMin;
      return minimos.map((m, i) => m + (ancho - sumaMin) * ((naturales[i] - m) / hueco));
    }
    // No caben ni los mínimos: se reducen las columnas que no son identificadores.
    const fijo = cols.reduce((s, c, i) => s + (esMono(c) ? minimos[i] : 0), 0);
    const f = (ancho - fijo) / (sumaMin - fijo);
    return minimos.map((m, i) => (esMono(cols[i]) ? m : m * f));
  })();

  // ── Medición de una celda ──
  const medir = (c, i, v) => {
    const k = contenido(c, v);
    const w = anchos[i] - 2 * rx;
    if (k.tipo === 'vacio') {
      // "Sin dato" siempre en un renglón (espacio no separable); si la columna es muy
      // angosta, baja el tamaño hasta caber.
      k.texto = T.vacio.replace(/ /g, '\u00A0');
      doc.font(T.fuente.cursiva).fontSize(T.tamano.nota);
      k.tam = Math.max(5.5, Math.min(T.tamano.nota, (T.tamano.nota * (anchos[i] - 3)) / doc.widthOfString(k.texto)));
      k.alto = k.tam * 1.16;
    } else if (k.tipo === 'insignia') {
      // Texto completo del estado, en los renglones que necesite (nunca "…").
      doc.font(T.fuente.negrita).fontSize(T.tamano.nota);
      k.anchoInsignia = Math.min(w, doc.widthOfString(k.texto) + 6);
      k.altoTexto = doc.heightOfString(k.texto, { width: k.anchoInsignia - 6, align: 'center' });
      k.alto = k.altoTexto + 3;
    } else if (k.tipo === 'indicador') {
      doc.font(T.fuente.negrita).fontSize(tam);
      k.alto = doc.heightOfString(k.texto, { width: w - T.indicador.diametro - 4 });
    } else {
      // Nombres, escuelas y tutores completos: el renglón crece lo necesario (nunca "…").
      doc.font(esMono(c) ? T.fuente.mono : T.fuente.normal).fontSize(tam);
      k.alto = doc.heightOfString(k.texto, { width: w });
    }
    return k;
  };

  const medirFila = (valores) => {
    const celdas = cols.map((c, i) => medir(c, i, valores[i]));
    return { celdas, alto: Math.max(...celdas.map((k) => k.alto)) + 2 * ry };
  };

  // El encabezado de la tabla va una sola vez por página (se repite en cada página nueva).
  let paginaConCabecera = -1;
  const cabecera = () => {
    const pagina = doc.bufferedPageRange().count;
    if (pagina === paginaConCabecera) throw new Error('Encabezado de tabla duplicado en la misma página.');
    paginaConCabecera = pagina;
    doc.font(T.fuente.negrita).fontSize(T.tamano.encabezadoTabla);
    const altos = cols.map((c, i) => doc.heightOfString(S(c.titulo), { width: anchos[i] - 2 * rx }));
    const alto = Math.max(...altos) + 2 * ry + 3;
    const y = doc.y;
    doc.rect(izq, y, ancho, alto).fill(C.primario);
    let x = izq;
    cols.forEach((c, i) => {
      fuente(doc, 'negrita', T.tamano.encabezadoTabla, C.blanco).text(S(c.titulo), x + rx, y + (alto - altos[i]) / 2, {
        width: anchos[i] - 2 * rx,
        align: alinear(c, i),
      });
      x += anchos[i];
    });
    // Línea de 1 pt bajo el encabezado; el contorno se cierra en `cerrar`.
    linea(ctx, y + alto, T.borde.tabla.color, T.borde.tabla.grosor);
    inicioTramo = y;
    doc.x = izq;
    doc.y = y + alto;
  };

  // Contorno de 1 pt del tramo de tabla de la página (sin líneas verticales interiores).
  let inicioTramo = null;
  const cerrar = () => {
    if (inicioTramo === null) return;
    doc.rect(izq, inicioTramo, ancho, doc.y - inicioTramo).lineWidth(T.borde.tabla.grosor).strokeColor(T.borde.tabla.color).stroke();
    inicioTramo = null;
  };

  // `total`: renglón de totales de una sección (negritas sobre fondo suave).
  const dibujarFila = ({ celdas, alto }, par, total = false) => {
    const y = doc.y;
    if (total) doc.rect(izq, y, ancho, alto).fill(C.primarioSuave);
    else if (par) doc.rect(izq, y, ancho, alto).fill(C.zebra);
    let x = izq;
    celdas.forEach((k, i) => {
      const c = cols[i];
      const w = anchos[i] - 2 * rx;
      if (k.tipo === 'vacio' && total) {
        // Celda sin total (p. ej. "Ruta" en el renglón TOTAL): en blanco, no es un dato faltante.
      } else if (k.tipo === 'vacio') {
        doc.rect(x + 1, y + 1, anchos[i] - 2, alto - 2).fill(C.vacioFondo);
        fuente(doc, 'cursiva', k.tam, C.vacioTexto).text(k.texto, x + 1, y + (alto - k.alto) / 2, { width: anchos[i] - 2, align: 'center', lineBreak: false });
      } else if (k.tipo === 'insignia') {
        const e = k.estilo;
        const yI = y + (alto - k.alto) / 2;
        insignia(doc, x + rx, yI, k.anchoInsignia, k.alto, e);
        fuente(doc, 'negrita', T.tamano.nota, e.texto).text(k.texto, x + rx + 3, yI + 1.8, { width: k.anchoInsignia - 6, align: 'center' });
      } else if (k.tipo === 'indicador') {
        const d = T.indicador.diametro;
        doc.circle(x + rx + d / 2, y + ry + tam * 0.55, d / 2).fill(k.color);
        fuente(doc, 'negrita', tam, k.color).text(k.texto, x + rx + d + 4, y + ry, { width: w - d - 4 });
      } else {
        const siNo = esSiNo(k.texto);
        doc.font(total ? T.fuente.negrita : esMono(c) ? T.fuente.mono : T.fuente.normal).fontSize(tam).fillColor(siNo ? C.estado : C.texto);
        doc.text(k.texto, x + rx, y + ry, { width: w, align: siNo ? 'center' : alinear(c, i) });
      }
      x += anchos[i];
    });
    linea(ctx, y + alto, T.borde.fila.color, T.borde.fila.grosor);
    doc.x = izq;
    doc.y = y + alto;
  };

  const sinRegistros = () => {
    fuente(doc, 'cursiva', T.tamano.texto, C.vacioTexto).text('Sin registros con los criterios seleccionados.', izq, doc.y + T.espacio.s, { width: ancho, align: 'center' });
    doc.y += T.espacio.s;
  };

  return { medirFila, cabecera, dibujarFila, sinRegistros, cerrar, anchos };
}

// ───────────── Resumen: total de registros, totales y desgloses ─────────────
// Los totales nunca van como renglón de la tabla: se presentan aquí.
export function PdfSummaryBox(ctx, reporte, datos, maxEntradas = T.resumen.maxEntradas[0]) {
  const { doc, izq, ancho } = ctx;
  const n = (v) => v.toLocaleString('es-MX');
  const filas = datos.filas;

  // Unidad del total ("25 alumnos" → "alumnos").
  const unidad = datos.totales.map((v) => (typeof v === 'string' ? v.match(/^\s*[\d.,]+\s+(\S.*)$/)?.[1] : null)).find(Boolean) || 'registros';

  const secciones = [];
  const totales = reporte.columnas
    .map((c, i) => [c, datos.totales[i], i])
    .filter(([, v, i]) => i > 0 && typeof v === 'number')
    .map(([c, v]) => ({ etiqueta: c.titulo, valor: textoCelda(v, c.tipo) }));
  if (totales.length) secciones.push({ titulo: 'Totales', entradas: totales });

  const desglose = ({ clave, titulo, orden = 'cantidad', insignias = false, presencia = null }) => {
    const max = maxEntradas;
    const i = reporte.columnas.findIndex((c) => c.titulo === clave);
    if (i < 0 || filas.length < 2) return;
    const cuenta = new Map();
    for (const f of filas) {
      const vacio = esVacio(f[i]) || String(f[i]).trim() === '';
      // `presencia`: solo cuenta si hay dato o no (p. ej. "Con fecha" / "Sin fecha").
      const v = presencia ? presencia[vacio ? 1 : 0] : vacio ? T.vacio : S(textoCelda(f[i], 'texto'));
      cuenta.set(v, (cuenta.get(v) || 0) + 1);
    }
    if (cuenta.size === filas.length) return; // un renglón por valor: no hay nada que agrupar
    let pares = [...cuenta];
    pares.sort(orden === 'nombre' ? (a, b) => a[0].localeCompare(b[0], 'es', { numeric: true }) : (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));
    if (pares.length > max) {
      const resto = pares.slice(max - 1);
      pares = [...pares.slice(0, max - 1), [`Otras (${resto.length})`, resto.reduce((s, p) => s + p[1], 0)]];
    }
    secciones.push({
      titulo,
      entradas: pares.map(([etiqueta, cant]) => ({
        etiqueta,
        valor: `${n(cant)}  (${((cant / filas.length) * 100).toFixed(1)}%)`,
        insignia: insignias ? T.insignias[etiqueta] || T.insignias.otro : null,
      })),
    });
  };
  for (const d of T.resumen.desgloses[reporte.ref] || T.resumen.desgloses.default) desglose(d);

  const pad = T.espacio.m;
  const altoBarra = 20;
  const altoEntrada = T.tamano.texto * 1.16 + 3;
  // Etiquetas completas (nombres de escuela incluidos): si no caben, ocupan más renglones.
  const sep = 2 * pad;
  const wS = secciones.length ? (ancho - 2 * pad - sep * (secciones.length - 1)) / secciones.length : 0;
  for (const s of secciones) {
    s.alto = 0;
    for (const e of s.entradas) {
      e.etiqueta = S(e.etiqueta === T.vacio ? T.vacio.replace(/ /g, '\u00A0') : e.etiqueta);
      doc.font(T.fuente.negrita).fontSize(T.tamano.texto);
      e.wEtiqueta = wS - (e.insignia ? 11 : 0) - (doc.widthOfString(e.valor) + 6);
      doc.font(T.fuente.normal).fontSize(T.tamano.texto);
      e.alto = Math.max(altoEntrada, doc.heightOfString(e.etiqueta, { width: e.wEtiqueta }) + 3);
      s.alto += e.alto;
    }
  }
  const altoRenglones = Math.max(0, ...secciones.map((s) => s.alto));
  const alto = altoBarra + (secciones.length ? pad + T.tamano.nota + T.espacio.s + altoRenglones : 0) + pad - 2;

  const dibujar = () => {
    const y = doc.y;
    doc.rect(izq, y, ancho, altoBarra).fill(C.primarioSuave);
    doc.rect(izq, y, ancho, alto).lineWidth(T.linea.caja).strokeColor(C.linea).stroke();
    doc.rect(izq, y, 3, altoBarra).fill(C.primario);
    fuente(doc, 'negrita', T.tamano.nota, C.primario).text('RESUMEN', izq + pad, y + (altoBarra - T.tamano.nota) / 2, { characterSpacing: 0.8, lineBreak: false });
    fuente(doc, 'negrita', T.tamano.subtitulo, C.texto).text(
      S(`Total de registros: ${n(filas.length)} ${unidad}`),
      izq,
      y + (altoBarra - T.tamano.subtitulo) / 2,
      { width: ancho - pad, align: 'right', lineBreak: false }
    );
    if (!secciones.length) {
      doc.y = y + alto;
      return;
    }
    secciones.forEach((s, k) => {
      const x = izq + pad + k * (wS + sep);
      let yy = y + altoBarra + pad;
      fuente(doc, 'negrita', T.tamano.nota, C.secundario).text(S(s.titulo).toUpperCase(), x, yy, { width: wS, characterSpacing: 0.5, lineBreak: false });
      yy += T.tamano.nota + T.espacio.s;
      for (const e of s.entradas) {
        let xT = x;
        if (e.insignia) {
          insignia(doc, x, yy + 1, 7, 7, e.insignia, 1.5);
          xT += 11;
        }
        fuente(doc, 'normal', T.tamano.texto, C.texto).text(e.etiqueta, xT, yy, { width: e.wEtiqueta });
        fuente(doc, 'negrita', T.tamano.texto, C.texto).text(e.valor, x, yy, { width: wS, align: 'right', lineBreak: false });
        doc.moveTo(x, yy + e.alto - 1.5).lineTo(x + wS, yy + e.alto - 1.5).lineWidth(T.linea.fila).strokeColor(C.lineaSuave).stroke();
        yy += e.alto;
      }
    });
    doc.x = izq;
    doc.y = y + alto;
  };
  return { alto, dibujar };
}

// ───────────── Notas ─────────────
export function PdfNotes(ctx, notas) {
  const { doc, izq, ancho } = ctx;
  const textos = notas.map((t) => S(`•  ${t}`));
  fuente(doc, 'normal', T.tamano.nota);
  const altos = textos.map((t) => doc.heightOfString(t, { width: ancho }));
  const altoTitulo = T.tamano.nota * 1.2;
  const alto = notas.length ? altoTitulo + T.espacio.xs + altos.reduce((s, h) => s + h + 2, 0) : 0;
  const dibujar = () => {
    const y0 = doc.y;
    fuente(doc, 'negrita', T.tamano.nota, C.primario).text('NOTAS', izq, y0, { width: ancho, characterSpacing: 0.6, lineBreak: false });
    let y = y0 + altoTitulo + T.espacio.xs;
    fuente(doc, 'normal', T.tamano.nota, C.secundario);
    textos.forEach((t, i) => {
      doc.text(t, izq, y + 2, { width: ancho });
      y += altos[i] + 2;
    });
    doc.x = izq;
    doc.y = y0 + alto; // termina exactamente donde se calculó (el plan de páginas depende de ello)
  };
  return { alto, dibujar };
}

// ───────────── QR del folio (vectorial: módulos como rectángulos) ─────────────
export function qrFolio(doc, folio, x, y, lado) {
  const { size, data } = QRCode.create(String(folio), { errorCorrectionLevel: 'M' }).modules;
  const m = lado / size;
  doc.save();
  for (let f = 0; f < size; f++) {
    for (let c = 0; c < size; c++) if (data[f * size + c]) doc.rect(x + c * m, y + f * m, m + 0.02, m + 0.02);
  }
  doc.fill('#000000').restore();
}

// ───────────── "Total de este reporte" (pie): alumnos si declara base, si no renglones ─────────────
export function totalDelReporte(datos) {
  const n = (v) => v.toLocaleString('es-MX');
  if (datos.base) return `${n(datos.base.alumnos)} alumnos`;
  const unidad = (datos.totales || []).map((v) => (typeof v === 'string' ? v.match(/^\s*[\d.,]+\s+(\S.*)$/)?.[1] : null)).find(Boolean) || 'registros';
  return `${n(datos.filas.length)} ${unidad}`;
}

// ───────────── Gráfica de barras horizontales (REP-GRD, REP-NUT, REP-TUR) ─────────────
export function PdfBarChart(ctx, reporte, datos) {
  const { doc, izq, ancho } = ctx;
  const clave = Object.keys(T.graficas).find((k) => reporte.ref.startsWith(k));
  if (!clave || !datos.filas.length) return { alto: 0, dibujar: () => {} };
  const g = T.graficas[clave];
  const col = (t) => reporte.columnas.findIndex((c) => c.titulo === t);
  const [iE, iV, iP] = [col(g.etiqueta), col(g.valor), col(g.porcentaje)];
  if (iE < 0 || iV < 0) return { alto: 0, dibujar: () => {} };
  const barras = datos.filas.map((f) => ({
    etiqueta: S(textoCelda(f[iE], 'texto') || T.vacio),
    valor: Number(f[iV]) || 0,
    pct: iP >= 0 && typeof f[iP] === 'number' ? f[iP] : null,
  }));
  const max = Math.max(1, ...barras.map((b) => b.valor));
  const pad = T.espacio.m;
  const altoBarra = 9;
  const paso = altoBarra + 5;
  const altoTitulo = T.tamano.nota + T.espacio.s;
  const alto = pad + altoTitulo + barras.length * paso + pad - 4;
  const dibujar = () => {
    const y0 = doc.y;
    doc.rect(izq, y0, ancho, alto).lineWidth(T.linea.regla).strokeColor(C.lineaSuave).stroke();
    fuente(doc, 'negrita', T.tamano.nota, C.secundario).text(S(g.titulo).toUpperCase(), izq + pad, y0 + pad, { characterSpacing: 0.5, lineBreak: false });
    doc.font(T.fuente.normal).fontSize(T.tamano.texto);
    const wEtiqueta = Math.min(ancho * 0.3, Math.max(...barras.map((b) => doc.widthOfString(b.etiqueta))) + T.espacio.m);
    const textoValor = (b) => `${b.valor.toLocaleString('es-MX')}${b.pct === null ? '' : `  (${(b.pct * 100).toFixed(1)}%)`}`;
    doc.font(T.fuente.negrita);
    const wValor = Math.max(...barras.map((b) => doc.widthOfString(textoValor(b)))) + T.espacio.s;
    const x0 = izq + pad + wEtiqueta;
    const wMax = ancho - 2 * pad - wEtiqueta - wValor;
    let y = y0 + pad + altoTitulo;
    for (const b of barras) {
      const w = (b.valor / max) * wMax;
      fuente(doc, 'normal', T.tamano.texto, C.texto).text(b.etiqueta, izq + pad, y + (altoBarra - T.tamano.texto) / 2, { width: wEtiqueta - T.espacio.s, lineBreak: false });
      if (w > 0) doc.rect(x0, y, Math.max(w, 1), altoBarra).fill(C.primario);
      fuente(doc, 'negrita', T.tamano.texto, C.texto).text(textoValor(b), x0 + w + T.espacio.xs, y + (altoBarra - T.tamano.texto) / 2, { lineBreak: false });
      y += paso;
    }
    // Eje: línea base donde nacen las barras.
    doc.moveTo(x0, y0 + pad + altoTitulo - 2).lineTo(x0, y - paso + altoBarra + 2).lineWidth(T.linea.regla).strokeColor(C.linea).stroke();
    doc.x = izq;
    doc.y = y0 + alto;
  };
  return { alto, dibujar };
}

// ───────────── Título de una sección adicional (desglose) ─────────────
export function PdfSectionTitle(ctx, titulo) {
  const { doc, izq, ancho } = ctx;
  fuente(doc, 'negrita', T.tamano.texto + 1, C.primario).text(S(titulo).toUpperCase(), izq, doc.y, { width: ancho, characterSpacing: 0.5 });
  doc.y += T.espacio.xs;
}
export const altoTituloSeccion = () => (T.tamano.texto + 1) * 1.16 + T.espacio.xs;
