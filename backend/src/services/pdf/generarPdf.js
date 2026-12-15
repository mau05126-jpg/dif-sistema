import PDFDocument from 'pdfkit';
import { TEMA as T } from './theme.js';
import { PdfSectionTitle, altoTituloSeccion, PdfBarChart, totalDelReporte, PdfCompactHeader, PdfFooter, PdfFrame, PdfHeader, PdfNotes, PdfPageCounter, PdfSummaryBox, PdfTable, PdfWatermark } from './componentes.js';

// Arma el PDF de cualquier Reporte Oficial o listado nominal con el tema único (theme.js):
// marco en todas las páginas; encabezado completo en la página 1 y compacto (una línea) en
// las demás; tabla con encabezado repetido; contador por página; resumen con totales y
// desgloses junto con las notas; pie con "Página X de Y".
// No cambia datos, folio ni cálculo: solo cómo se presentan.

// Columnas del PDF: el orden y los anchos del tema si el formato los define (p. ej. LST-BEN-01);
// si no, las del reporte tal cual. Si falta alguna columna de la vista, se usan las del reporte.
export function prepararVista(reporte, datos) {
  const def = T.vistas[reporte.ref];
  const indice = (titulo) => reporte.columnas.findIndex((c) => c.titulo === titulo);
  if (def && def.every((v) => v.origen === null || indice(v.origen) >= 0)) {
    const columnas = def.map((v) =>
      v.origen === null
        ? { titulo: v.titulo, clave: 'No.', tipo: 'numero', mm: v.mm, fuente: null }
        : { titulo: v.titulo, clave: v.origen, tipo: reporte.columnas[indice(v.origen)].tipo, mm: v.mm, fuente: indice(v.origen) }
    );
    const filas = datos.filas.map((f, k) => columnas.map((c) => (c.fuente === null ? k + 1 : f[c.fuente])));
    return { columnas, filas };
  }
  return { columnas: reporte.columnas.map((c) => ({ titulo: c.titulo, clave: c.titulo, tipo: c.tipo })), filas: datos.filas };
}

// Horizontal cuando hay más de 6 columnas o alguna de texto largo (CURP, escuela, tutor…).
export const esHorizontal = (columnas) =>
  columnas.length > T.pagina.maxColumnasVertical || columnas.some((c) => T.columnasLargas.has(c.clave));

// Datos de prueba: marcado explícito, variable de entorno o todas las CURP ficticias (PRUE…).
export function esDatosPrueba(reporte, datos, meta) {
  if (meta.prueba === true || process.env.REPORTES_DATOS_PRUEBA === '1') return true;
  const i = reporte.columnas.findIndex((c) => c.titulo === 'CURP');
  const curps = i < 0 ? [] : datos.filas.map((f) => f[i]).filter((v) => typeof v === 'string' && v.trim());
  return curps.length > 0 && curps.every((v) => v.startsWith('PRUE'));
}

// Integridad de la paginación: cada renglón se dibuja exactamente una vez y los tramos de
// las páginas son consecutivos (1–13, 14–25…), sin huecos ni repetidos. Si no, no hay PDF.
export function verificarPaginacion(paginas, dibujadas, total) {
  const tramos = paginas.filter((p) => p.desde);
  let siguiente = 1;
  for (const p of tramos) {
    if (p.desde !== siguiente || p.hasta < p.desde) {
      throw Object.assign(new Error(`Paginación inconsistente: se esperaba el renglón ${siguiente} y la página empieza en ${p.desde}.`), { status: 500 });
    }
    siguiente = p.hasta + 1;
  }
  if (dibujadas !== total || siguiente - 1 !== total) {
    throw Object.assign(new Error(`Paginación inconsistente: ${dibujadas} renglones dibujados de ${total}.`), { status: 500 });
  }
}

export function generarPdf(reporte, datos, meta) {
  const vista = prepararVista(reporte, datos);
  const horizontal = esHorizontal(vista.columnas);
  const prueba = esDatosPrueba(reporte, datos, meta);
  const M = T.pagina.margen;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: T.pagina.tamano,
      layout: horizontal ? 'landscape' : 'portrait',
      margins: { top: M.superior, bottom: M.inferior, left: M.lateral, right: M.lateral },
      bufferPages: true,
      info: { Title: `${reporte.titulo} — ${meta.folio}`, Author: meta.autor, Subject: reporte.ref, Creator: T.institucion.difCompleto },
    });
    // Fuentes TrueType incrustadas (en subconjunto): ningún texto depende del lector.
    for (const [nombre, archivo] of Object.entries(T.archivosFuente)) doc.registerFont(nombre, archivo);
    doc.font(T.fuente.normal);
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    const ctx = {
      doc,
      izq: M.lateral,
      ancho: doc.page.width - 2 * M.lateral,
      reporte,
      meta,
      limite: () => doc.page.height - M.inferior - T.contador.reserva,
      totalReporte: totalDelReporte(datos),
    };
    const tabla = PdfTable(ctx, vista);
    let actual = tabla; // tabla en curso (la principal o la de una sección)
    const paginas = []; // por página: { desde, hasta } de los renglones de la tabla
    let dibujadas = 0;

    const nuevaPagina = (conTabla) => {
      if (paginas.length) {
        actual.cerrar();
        doc.addPage();
      }
      paginas.push({ desde: null, hasta: null });
      if (prueba) PdfWatermark(ctx); // debajo del contenido
      if (paginas.length === 1) PdfHeader(ctx);
      else doc.y = T.pagina.margen.superior + T.compacto.alto; // se dibuja al final (lleva "Página X de Y")
      ctx.inicioContenido = doc.y;
      if (conTabla) actual.cabecera();
    };

    nuevaPagina(true);
    if (!vista.filas.length) tabla.sinRegistros();
    vista.filas.forEach((valores, k) => {
      const fila = tabla.medirFila(valores);
      if (doc.y + fila.alto > ctx.limite()) nuevaPagina(true);
      tabla.dibujarFila(fila, k % 2 === 1);
      dibujadas += 1;
      const p = paginas[paginas.length - 1];
      p.desde ??= k + 1;
      p.hasta = k + 1;
    });
    tabla.cerrar();
    verificarPaginacion(paginas, dibujadas, vista.filas.length);

    const espacio = T.espacio.l;
    const notas = PdfNotes(ctx, datos.notas);
    const grafica = PdfBarChart(ctx, reporte, datos);

    // La gráfica (si el formato la lleva) va enseguida de la tabla, o al inicio de la página
    // siguiente si no cabe.
    if (grafica.alto) {
      if (doc.y + espacio + grafica.alto > ctx.limite()) nuevaPagina(false);
      doc.y += espacio;
      grafica.dibujar();
    }

    // Secciones adicionales (desgloses, p. ej. REP-NUT por plantel y por ruta): cada una con
    // su título, su encabezado (repetido en cada página) y su renglón de total al final.
    for (const sec of datos.secciones || []) {
      const vistaSec = { columnas: sec.columnas.map((c) => ({ titulo: c.titulo, clave: c.titulo, tipo: c.tipo })), filas: sec.filas };
      const tablaSec = PdfTable(ctx, vistaSec);
      const primera = sec.filas.length ? tablaSec.medirFila(sec.filas[0]).alto : 0;
      const encabezado = T.tamano.encabezadoTabla * 2.4 + 2 * T.celda.rellenoY;
      if (doc.y + espacio + altoTituloSeccion() + encabezado + primera > ctx.limite()) nuevaPagina(false);
      doc.y += espacio;
      PdfSectionTitle(ctx, sec.titulo);
      actual = tablaSec;
      tablaSec.cabecera();
      const renglones = [...sec.filas.map((f) => [f, false]), ...(sec.totales ? [[sec.totales, true]] : [])];
      renglones.forEach(([valores, esTotal], k) => {
        const fila = tablaSec.medirFila(valores);
        if (doc.y + fila.alto > ctx.limite()) nuevaPagina(true);
        tablaSec.dibujarFila(fila, k % 2 === 1, esTotal);
      });
      tablaSec.cerrar();
    }

    // Resumen y notas van juntos en una página: donde termina la tabla si caben; si no, con el
    // resumen reducido (6 renglones por desglose); si no, en una página nueva (completos o
    // reducidos). Solo si ni así caben se separan.
    const grupo = (max) => {
      const bloques = [PdfSummaryBox(ctx, reporte, datos, max), notas].filter((b) => b.alto);
      return { bloques, alto: bloques.reduce((s, b) => s + espacio + b.alto, 0) };
    };
    const [completo, reducido] = T.resumen.maxEntradas.map(grupo);
    const libre = ctx.limite() - doc.y;
    const pagina = ctx.limite() - (T.pagina.margen.superior + T.compacto.alto);
    let elegido = [completo, reducido].find((g) => g.alto <= libre);
    if (!elegido) {
      elegido = [completo, reducido].find((g) => g.alto <= pagina) || reducido;
      nuevaPagina(false);
    }
    for (const b of elegido.bloques) {
      if (doc.y + espacio + b.alto > ctx.limite()) nuevaPagina(false);
      doc.y += espacio;
      b.dibujar();
    }

    // Marco, encabezado compacto, contador y pie en todas las páginas (ya se conoce el total).
    const rango = doc.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      doc.switchToPage(rango.start + i);
      PdfFrame(ctx);
      if (i > 0) PdfCompactHeader(ctx, i + 1, rango.count);
      PdfPageCounter(ctx, paginas[i], vista.filas.length);
      PdfFooter(ctx, i + 1, rango.count);
    }
    doc.end();
  });
}

