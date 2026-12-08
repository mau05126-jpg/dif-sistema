import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

// Arma el archivo (PDF o XLSX) de un Reporte Oficial a partir de los datos que
// devuelve su consulta (services/reportesOficiales.js). Ambos formatos llevan el
// mismo encabezado institucional, folio, ciclo, autor, notas y fila de totales.

const INSTITUCION = 'Sistema Municipal DIF de San Felipe del Progreso';
const VINO = '#69002D';
const VINO_CLARO = '#8C1642';
const ARENA = '#D9BFA0';
const GRIS = '#5A5A5A';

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

export function generarPdf(reporte, datos, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      layout: reporte.horizontal ? 'landscape' : 'portrait',
      margins: { top: 40, bottom: 50, left: 40, right: 40 },
      bufferPages: true,
      info: { Title: `${reporte.titulo} — ${meta.folio}`, Author: meta.autor, Subject: reporte.ref, Creator: INSTITUCION },
    });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const izq = doc.page.margins.left;
    const ancho = doc.page.width - izq - doc.page.margins.right;
    const limiteInferior = () => doc.page.height - doc.page.margins.bottom;

    // Encabezado institucional (solo en la primera página).
    doc.rect(0, 0, doc.page.width, 8).fill(VINO);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(VINO).text(INSTITUCION.toUpperCase(), izq, 24, { width: ancho, characterSpacing: 0.5 });
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#1B1C1C').text(reporte.titulo, { width: ancho });
    doc.moveDown(0.2);
    doc.font('Helvetica').fontSize(8.5).fillColor(GRIS).text(lineaEmision(meta), { width: ancho });
    if (meta.subtitulo) doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(GRIS).text(meta.subtitulo, { width: ancho });
    doc.moveDown(0.4);
    doc.moveTo(izq, doc.y).lineTo(izq + ancho, doc.y).lineWidth(1).strokeColor(ARENA).stroke();
    doc.moveDown(0.6);

    // Tabla: anchos proporcionales a `ancho` de cada columna.
    const pesos = reporte.columnas.reduce((s, c) => s + c.ancho, 0);
    const anchos = reporte.columnas.map((c) => (c.ancho / pesos) * ancho);
    const relleno = 4;
    const altoFila = 16;

    const dibujarFila = (valores, { cabecera = false, total = false, par = false } = {}) => {
      const alto = cabecera ? 26 : altoFila;
      const y = doc.y;
      if (cabecera) doc.rect(izq, y, ancho, alto).fill(VINO);
      else if (total) doc.rect(izq, y, ancho, alto).fill('#F3E9DD');
      else if (par) doc.rect(izq, y, ancho, alto).fill('#FAF6F2');
      let x = izq;
      reporte.columnas.forEach((c, i) => {
        const texto = cabecera ? c.titulo : textoCelda(valores[i], c.tipo);
        const opciones = { width: anchos[i] - relleno * 2, align: c.tipo === 'texto' ? 'left' : 'right' };
        doc
          .font(cabecera || total ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(cabecera ? 8 : 8.5)
          .fillColor(cabecera ? '#FFFFFF' : '#1B1C1C');
        if (cabecera) {
          // Títulos de hasta dos renglones, centrados verticalmente en la franja.
          const altoTexto = doc.heightOfString(texto, opciones);
          doc.text(texto, x + relleno, y + Math.max(2, (alto - altoTexto) / 2), opciones);
        } else {
          doc.text(texto, x + relleno, y + (alto - 9) / 2, { ...opciones, lineBreak: false, ellipsis: true, height: alto });
        }
        x += anchos[i];
      });
      doc.x = izq;
      doc.y = y + alto;
    };

    const asegurarEspacio = (alto) => {
      if (doc.y + alto > limiteInferior()) {
        doc.addPage();
        dibujarFila(null, { cabecera: true });
      }
    };

    dibujarFila(null, { cabecera: true });
    datos.filas.forEach((fila, i) => {
      asegurarEspacio(altoFila);
      dibujarFila(fila, { par: i % 2 === 1 });
    });
    asegurarEspacio(altoFila);
    dibujarFila(datos.totales, { total: true });
    doc.moveTo(izq, doc.y).lineTo(izq + ancho, doc.y).lineWidth(0.8).strokeColor(VINO_CLARO).stroke();

    if (datos.notas.length) {
      doc.moveDown(1);
      if (doc.y + 40 > limiteInferior()) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(9).fillColor(VINO).text('Notas', izq, doc.y, { width: ancho });
      doc.font('Helvetica').fontSize(8.5).fillColor(GRIS);
      for (const nota of datos.notas) doc.text(`•  ${nota}`, { width: ancho });
    }

    // Pie en todas las páginas. Se quita el margen inferior mientras se escribe
    // para que pdfkit no abra una página nueva al escribir debajo de él.
    const rango = doc.bufferedPageRange();
    for (let i = rango.start; i < rango.start + rango.count; i++) {
      doc.switchToPage(i);
      const margen = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const y = doc.page.height - 32;
      doc.moveTo(izq, y - 6).lineTo(izq + ancho, y - 6).lineWidth(0.5).strokeColor(ARENA).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor(GRIS);
      doc.text(`${INSTITUCION} · ${reporte.ref} · Folio ${meta.folio}`, izq, y, { width: ancho, lineBreak: false });
      doc.text(`Página ${i - rango.start + 1} de ${rango.count}`, izq, y, { width: ancho, align: 'right', lineBreak: false });
      doc.page.margins.bottom = margen;
    }
    doc.end();
  });
}
