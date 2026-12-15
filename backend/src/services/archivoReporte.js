import ExcelJS from 'exceljs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

// Arma el archivo (PDF o XLSX) de un Reporte Oficial a partir de los datos que
// devuelve su consulta (services/reportesOficiales.js). Ambos formatos llevan el
// mismo encabezado institucional, folio, ciclo, autor, notas y fila de totales.

const INSTITUCION = 'Sistema Municipal DIF de San Felipe del Progreso';
const PROGRAMA = 'Programa de Desayunos Escolares';
const VINO = '#69002D';

// Logos del encabezado del PDF (PNG con fondo transparente). La ruta se arma desde
// este archivo y no desde el directorio de ejecución: funciona igual en el VPS.
const DIR_ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets');
const LOGO_DIF = path.join(DIR_ASSETS, 'logo_dif_sin_evolution.png'); // 266×158 px
const ESCUDO_AYUNTAMIENTO = path.join(DIR_ASSETS, 'logo_ayuntamiento_transparente.png'); // 91×103 px

// Sistema visual único de todos los PDF (Reportes Oficiales y listados nominales).
const CM = 72 / 2.54;
const ESTILO_PDF = {
  margen: { vertical: 2 * CM, lateral: 2 * CM, lateralHorizontal: 1.5 * CM },
  fuente: { normal: 'Helvetica', negrita: 'Helvetica-Bold', cursiva: 'Helvetica-Oblique' },
  // Escala fija: título, subtítulo, texto (tabla y datos de emisión), nota (notas y pie).
  tamano: { titulo: 15, subtitulo: 10, texto: 8.5, nota: 7.5 },
  color: {
    primario: VINO,
    primarioSuave: '#F4ECEF',
    texto: '#1F1F1F',
    secundario: '#5F6368',
    linea: '#C9CDD2',
    zebra: '#F6F7F8',
    blanco: '#FFFFFF',
  },
  logo: {
    difAncho: 3 * CM, // ~3 cm en la página 1
    difAnchoCorto: 1.5 * CM, // ~1.5 cm en las siguientes
    escudoAlto: 2 * CM, // ~2 cm: el escudo es de 91×103 px, no se agranda más
  },
  celda: { rellenoX: 4, rellenoY: 3.5 },
  altoFirmas: 78,
  vacio: '—',
};
// Proporción de los logos (alto / ancho), para conservarla al escalar.
const PROPORCION_DIF = 158 / 266;
const PROPORCION_ESCUDO = 91 / 103; // ancho / alto

const ROLES = { admin: 'Administrador', operador: 'Operador', consultor: 'Consultor' };

export const MIME_REPORTE = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function fechaHora(d) {
  return d.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Mexico_City' });
}

function textoCelda(valor, tipo) {
  if (valor === '' || valor === null || valor === undefined) return '';
  // Texto en una columna numérica (p. ej. "TOTAL" en la columna No.): se imprime tal cual.
  if (typeof valor === 'string' && Number.isNaN(Number(valor))) return valor;
  if (tipo === 'numero') return Number(valor).toLocaleString('es-MX');
  if (tipo === 'porcentaje') return `${(Number(valor) * 100).toFixed(1)}%`;
  return String(valor);
}

const fechaCorta = (iso) => iso.split('-').reverse().join('/');

function lineaEmision(meta) {
  const periodo = meta.periodo ? ` · Periodo del ${fechaCorta(meta.periodo.inicio)} al ${fechaCorta(meta.periodo.fin)}` : '';
  return `Folio ${meta.folio} · Ciclo escolar ${meta.ciclo}${periodo} · Corte al ${fechaHora(meta.fecha)} · Emitió: ${meta.autor} (${ROLES[meta.rol] || meta.rol})`;
}

export async function generarXlsx(reporte, datos, meta) {
  const libro = new ExcelJS.Workbook();
  libro.creator = meta.autor;
  libro.company = INSTITUCION;
  libro.title = reporte.titulo;
  libro.subject = meta.folio;
  libro.created = meta.fecha;

  const hoja = libro.addWorksheet(reporte.ref, {
    pageSetup: { orientation: reporte.horizontal ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const ncol = reporte.columnas.length;
  hoja.columns = reporte.columnas.map((c) => ({ width: Math.max(c.ancho, c.titulo.length + 2) }));

  const encabezado = (texto, fuente) => {
    const fila = hoja.addRow([texto]);
    hoja.mergeCells(fila.number, 1, fila.number, ncol);
    fila.getCell(1).font = fuente;
  };
  encabezado(INSTITUCION, { bold: true, size: 12, color: { argb: 'FF69002D' } });
  encabezado(`${reporte.titulo} (${reporte.ref})`, { bold: true, size: 14 });
  encabezado(lineaEmision(meta), { size: 9, color: { argb: 'FF5A5A5A' } });
  if (meta.subtitulo) encabezado(meta.subtitulo, { size: 9, italic: true, color: { argb: 'FF5A5A5A' } });
  hoja.addRow([]);

  const cab = hoja.addRow(reporte.columnas.map((c) => c.titulo));
  cab.eachCell((celda) => {
    celda.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF69002D' } };
    celda.alignment = { vertical: 'middle', wrapText: true };
  });
  hoja.views = [{ state: 'frozen', ySplit: cab.number }];

  const formatear = (fila) =>
    reporte.columnas.forEach((c, i) => {
      if (c.tipo === 'numero') fila.getCell(i + 1).numFmt = '#,##0';
      if (c.tipo === 'porcentaje') fila.getCell(i + 1).numFmt = '0.0%';
    });

  for (const valores of datos.filas) formatear(hoja.addRow(valores));
  hoja.autoFilter = { from: { row: cab.number, column: 1 }, to: { row: cab.number + datos.filas.length, column: ncol } };

  const tot = hoja.addRow(datos.totales);
  formatear(tot);
  tot.eachCell((celda) => {
    celda.font = { bold: true };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E9DD' } };
  });

  if (datos.notas.length) {
    hoja.addRow([]);
    hoja.addRow(['Notas:']).getCell(1).font = { bold: true };
    for (const nota of datos.notas) encabezado(`• ${nota}`, { size: 9, italic: true });
  }

  return Buffer.from(await libro.xlsx.writeBuffer());
}

// Celda de PDF: un dato vacío se muestra como "—" para distinguirlo de un error.
const textoPdf = (valor, tipo) => (valor === '' || valor === null || valor === undefined ? ESTILO_PDF.vacio : textoCelda(valor, tipo));

// Los Reportes Oficiales (REP-…) llevan bloque de firmas; los listados (LST-…), no.
const llevaFirmas = (reporte) => /^REP-/.test(reporte.ref);

export function generarPdf(reporte, datos, meta) {
  const E = ESTILO_PDF;
  const horizontal = Boolean(reporte.horizontal);
  const lateral = horizontal ? E.margen.lateralHorizontal : E.margen.lateral;
  const firmas = llevaFirmas(reporte);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      layout: horizontal ? 'landscape' : 'portrait',
      margins: { top: E.margen.vertical, bottom: E.margen.vertical, left: lateral, right: lateral },
      bufferPages: true,
      info: { Title: `${reporte.titulo} — ${meta.folio}`, Author: meta.autor, Subject: reporte.ref, Creator: INSTITUCION },
    });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const izq = lateral;
    const ancho = doc.page.width - 2 * lateral;
    const arriba = E.margen.vertical;
    const limite = () => doc.page.height - E.margen.vertical;
    const fuente = (tipo, tam, color = E.color.texto) => doc.font(E.fuente[tipo]).fontSize(tam).fillColor(color);
    const linea = (y, color, grosor = 0.6) => doc.moveTo(izq, y).lineTo(izq + ancho, y).lineWidth(grosor).strokeColor(color).stroke();

    // ── Encabezado de la página 1: logo DIF · institución · escudo; título y folio ──
    const encabezadoCompleto = () => {
      doc.rect(izq, arriba, ancho, 3).fill(E.color.primario);
      const y = arriba + 10;
      const anchoDif = E.logo.difAncho;
      const altoDif = anchoDif * PROPORCION_DIF;
      const altoEsc = E.logo.escudoAlto;
      const anchoEsc = altoEsc * PROPORCION_ESCUDO;
      const altoBanda = Math.max(altoDif, altoEsc);
      doc.image(LOGO_DIF, izq, y + (altoBanda - altoDif) / 2, { width: anchoDif });
      doc.image(ESCUDO_AYUNTAMIENTO, izq + ancho - anchoEsc, y + (altoBanda - altoEsc) / 2, { height: altoEsc });

      // Texto institucional centrado entre los dos logos.
      const xT = izq + anchoDif + 12;
      const anchoT = ancho - anchoDif - anchoEsc - 24;
      fuente('negrita', E.tamano.subtitulo, E.color.primario);
      const altoT = doc.heightOfString(INSTITUCION.toUpperCase(), { width: anchoT, characterSpacing: 0.3 }) + 4 + doc.fontSize(E.tamano.texto).currentLineHeight(true);
      const yT = y + (altoBanda - altoT) / 2;
      fuente('negrita', E.tamano.subtitulo, E.color.primario).text(INSTITUCION.toUpperCase(), xT, yT, { width: anchoT, align: 'center', characterSpacing: 0.3 });
      fuente('normal', E.tamano.texto, E.color.secundario).text(`${PROGRAMA} · Ciclo escolar ${meta.ciclo}`, xT, doc.y + 4, { width: anchoT, align: 'center' });

      // Título a la izquierda; recuadro de folio a la derecha.
      const yTitulo = y + altoBanda + 12;
      const anchoFolio = 150;
      const altoFolio = 40;
      const anchoTitulo = ancho - anchoFolio - 16;
      const xF = izq + ancho - anchoFolio;
      doc.roundedRect(xF, yTitulo, anchoFolio, altoFolio, 3).lineWidth(0.6).strokeColor(E.color.linea).stroke();
      fuente('normal', E.tamano.nota, E.color.secundario).text('FOLIO', xF + 8, yTitulo + 6, { width: anchoFolio - 16, characterSpacing: 0.4 });
      fuente('negrita', E.tamano.subtitulo, E.color.texto).text(meta.folio, xF + 8, yTitulo + 15, { width: anchoFolio - 16, lineBreak: false });
      fuente('normal', E.tamano.nota, E.color.secundario).text(reporte.ref, xF + 8, yTitulo + 28, { width: anchoFolio - 16, lineBreak: false });

      fuente('negrita', E.tamano.titulo, E.color.texto).text(reporte.titulo, izq, yTitulo, { width: anchoTitulo });
      const periodo = meta.periodo ? `Periodo del ${fechaCorta(meta.periodo.inicio)} al ${fechaCorta(meta.periodo.fin)}   ·   ` : '';
      fuente('normal', E.tamano.texto, E.color.secundario).text(
        `${periodo}Corte al ${fechaHora(meta.fecha)}   ·   Emitió: ${meta.autor} (${ROLES[meta.rol] || meta.rol})`,
        izq, doc.y + 3, { width: anchoTitulo }
      );
      if (meta.subtitulo) fuente('cursiva', E.tamano.texto, E.color.secundario).text(meta.subtitulo, izq, doc.y + 1, { width: anchoTitulo });
      doc.y = Math.max(doc.y, yTitulo + altoFolio) + 8;
      linea(doc.y, E.color.linea);
      doc.y += 8;
    };

    // ── Encabezado corto (páginas 2 en adelante): logo DIF pequeño, título y folio ──
    const encabezadoCorto = () => {
      doc.rect(izq, arriba, ancho, 3).fill(E.color.primario);
      const y = arriba + 8;
      const anchoDif = E.logo.difAnchoCorto;
      const altoDif = anchoDif * PROPORCION_DIF;
      doc.image(LOGO_DIF, izq, y, { width: anchoDif });
      const yTexto = y + (altoDif - E.tamano.texto) / 2;
      fuente('negrita', E.tamano.texto, E.color.primario).text(reporte.titulo, izq + anchoDif + 10, yTexto, { width: ancho - anchoDif - 180, lineBreak: false, ellipsis: true });
      fuente('normal', E.tamano.texto, E.color.secundario).text(`Folio ${meta.folio}`, izq, yTexto, { width: ancho, align: 'right', lineBreak: false });
      doc.y = y + altoDif + 8;
    };

    // ── Anchos de columna, como el "auto layout" de una tabla HTML ──
    // Mínimo: la palabra más ancha (nunca se parte una palabra, así la CURP y la CCT
    // salen completas). Natural: el texto completo en un renglón. El espacio entre
    // ambos se reparte según cuánto le falta a cada columna para su ancho natural.
    const calcularAnchos = (tam) => {
      const pad = 2 * E.celda.rellenoX + 1;
      const minimos = [];
      const naturales = reporte.columnas.map((c, i) => {
        doc.font(E.fuente.negrita).fontSize(tam);
        let minimo = Math.max(...c.titulo.split(/\s+/).map((p) => doc.widthOfString(p)));
        let natural = doc.widthOfString(c.titulo) * 0.6; // el encabezado admite 2 renglones
        doc.font(E.fuente.normal).fontSize(tam);
        for (const fila of [...datos.filas, datos.totales]) {
          const texto = textoPdf(fila[i], c.tipo);
          natural = Math.max(natural, doc.widthOfString(texto));
          for (const palabra of texto.split(/\s+/)) minimo = Math.max(minimo, doc.widthOfString(palabra));
        }
        minimos[i] = Math.min(minimo + pad, ancho * 0.3);
        return Math.max(minimos[i], Math.min(natural + pad, ancho * 0.35));
      });
      const sumaMin = minimos.reduce((s, v) => s + v, 0);
      const sumaNat = naturales.reduce((s, v) => s + v, 0);
      if (sumaNat <= ancho) return { cabe: true, anchos: naturales.map((v) => v + (ancho - sumaNat) * (v / sumaNat)) };
      const sobra = ancho - sumaMin;
      const hueco = sumaNat - sumaMin;
      return { cabe: sobra >= 0, anchos: minimos.map((m, i) => m + Math.max(0, sobra) * ((naturales[i] - m) / hueco)) };
    };
    // Si las columnas no caben con el tamaño de texto, la tabla baja al tamaño de nota.
    let tamTabla = E.tamano.texto;
    let { cabe, anchos } = calcularAnchos(tamTabla);
    if (!cabe) {
      tamTabla = E.tamano.nota;
      ({ anchos } = calcularAnchos(tamTabla));
    }

    const textosDe = (valores, modo) =>
      reporte.columnas.map((c, i) => {
        if (modo === 'cabecera') return c.titulo;
        // En la fila TOTAL las celdas vacías quedan en blanco: ahí no falta ningún dato.
        if (modo === 'total') return valores[i] === '' || valores[i] == null ? '' : textoCelda(valores[i], c.tipo);
        return textoPdf(valores[i], c.tipo);
      });
    const altoFila = (textos, negrita) => {
      doc.font(negrita ? E.fuente.negrita : E.fuente.normal).fontSize(tamTabla);
      return Math.max(...textos.map((t, i) => doc.heightOfString(t, { width: anchos[i] - 2 * E.celda.rellenoX }))) + 2 * E.celda.rellenoY;
    };
    const altoDatos = (fila) => altoFila(textosDe(fila, 'dato'), false);

    const dibujarFila = (valores, modo, par = false) => {
      const textos = textosDe(valores, modo);
      const negrita = modo !== 'dato';
      const alto = altoFila(textos, negrita);
      const y = doc.y;
      if (modo === 'cabecera') doc.rect(izq, y, ancho, alto).fill(E.color.primario);
      else if (modo === 'total') doc.rect(izq, y, ancho, alto).fill(E.color.primarioSuave);
      else if (par) doc.rect(izq, y, ancho, alto).fill(E.color.zebra);
      let x = izq;
      reporte.columnas.forEach((c, i) => {
        const esVacio = modo === 'dato' && textos[i] === E.vacio;
        const color = modo === 'cabecera' ? E.color.blanco : esVacio ? E.color.secundario : E.color.texto;
        const alinear = esVacio ? 'center' : c.tipo === 'texto' ? 'left' : 'right';
        doc.font(negrita ? E.fuente.negrita : E.fuente.normal).fontSize(tamTabla).fillColor(color);
        doc.text(textos[i], x + E.celda.rellenoX, y + E.celda.rellenoY, { width: anchos[i] - 2 * E.celda.rellenoX, align: alinear });
        x += anchos[i];
      });
      if (modo === 'total') doc.moveTo(izq, y).lineTo(izq + ancho, y).lineWidth(1).strokeColor(E.color.primario).stroke();
      else if (modo === 'dato') doc.moveTo(izq, y + alto).lineTo(izq + ancho, y + alto).lineWidth(0.3).strokeColor(E.color.linea).stroke();
      doc.x = izq;
      doc.y = y + alto;
    };

    // Bloque final (TOTAL + notas + firmas): se mide para no dejarlo solo en una página.
    const altoNotas = () => {
      if (!datos.notas.length) return 0;
      fuente('normal', E.tamano.nota);
      return 22 + datos.notas.reduce((s, n) => s + doc.heightOfString(`•  ${n}`, { width: ancho }) + 2, 0);
    };
    const altoFinal = altoFila(textosDe(datos.totales, 'total'), true) + altoNotas() + (firmas ? E.altoFirmas + 16 : 0);

    const nuevaPagina = () => {
      doc.addPage();
      encabezadoCorto();
      dibujarFila(null, 'cabecera');
    };

    encabezadoCompleto();
    dibujarFila(null, 'cabecera');
    const n = datos.filas.length;
    datos.filas.forEach((fila, i) => {
      // Las 2 últimas filas viajan con el bloque final: el TOTAL nunca queda solo.
      const necesario = i >= n - 2 ? datos.filas.slice(i).reduce((s, f) => s + altoDatos(f), 0) + altoFinal : altoDatos(fila);
      if (doc.y + necesario > limite()) nuevaPagina();
      dibujarFila(fila, 'dato', i % 2 === 1);
    });
    if (doc.y + altoFinal > limite()) nuevaPagina();
    dibujarFila(datos.totales, 'total');

    if (datos.notas.length) {
      doc.y += 12;
      fuente('negrita', E.tamano.nota, E.color.primario).text('NOTAS', izq, doc.y, { width: ancho, characterSpacing: 0.4 });
      doc.y += 2;
      fuente('normal', E.tamano.nota, E.color.secundario);
      for (const nota of datos.notas) doc.text(`•  ${nota}`, izq, doc.y + 2, { width: ancho });
    }

    if (firmas) {
      // Al pie de la última página (o justo debajo del contenido si no hay espacio libre).
      const y = Math.max(doc.y + 16, limite() - E.altoFirmas);
      const separacion = 30;
      const anchoF = (ancho - 2 * separacion) / 3;
      ['Elaboró', 'Revisó', 'Vo. Bo.'].forEach((etiqueta, k) => {
        const x = izq + k * (anchoF + separacion);
        fuente('negrita', E.tamano.nota, E.color.secundario).text(etiqueta.toUpperCase(), x, y, { width: anchoF, align: 'center', characterSpacing: 0.4 });
        doc.moveTo(x + 10, y + 50).lineTo(x + anchoF - 10, y + 50).lineWidth(0.6).strokeColor(E.color.texto).stroke();
        fuente('normal', E.tamano.nota, E.color.secundario).text('Nombre, cargo y firma', x, y + 55, { width: anchoF, align: 'center' });
      });
    }

    // Pie en todas las páginas, dentro del margen inferior (zona imprimible). Se quita
    // el margen mientras se escribe para que pdfkit no abra una página nueva.
    const rango = doc.bufferedPageRange();
    for (let i = rango.start; i < rango.start + rango.count; i++) {
      doc.switchToPage(i);
      const margen = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const y = doc.page.height - E.margen.vertical + 12;
      linea(y - 5, E.color.linea, 0.5);
      fuente('normal', E.tamano.nota, E.color.secundario);
      doc.text(`${INSTITUCION} · ${reporte.ref} · Folio ${meta.folio}`, izq, y, { width: ancho, lineBreak: false });
      doc.text(`Página ${i - rango.start + 1} de ${rango.count}`, izq, y, { width: ancho, align: 'right', lineBreak: false });
      doc.page.margins.bottom = margen;
    }
    doc.end();
  });
}
