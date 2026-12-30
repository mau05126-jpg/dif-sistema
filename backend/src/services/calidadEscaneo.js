import { PDFParse } from 'pdf-parse';

// Resolución de un PDF escaneado. Un escaneo comprimido (p. ej. a 150 ppp) se ve bien en
// pantalla, pero el OCR pierde letras y deja campos vacíos: se avisa para que lo repitan.
// Medido con el formato del DIFEM: a 300 ppp se lee completo; a 200 ppp o menos, no siempre.
export const PPP_MINIMO = 250;
export const PPP_RECOMENDADO = 300;

// Se calcula contra una hoja carta, no contra el tamaño declarado en el PDF: algunas
// aplicaciones de escaneo declaran hojas enormes y darían un valor falso.
const PULGADAS_CARTA = 8.5 * 11;

/** Puntos por pulgada equivalentes a partir de las imágenes ({ width, height }) de una página. */
export function pppDeImagenes(imagenes = []) {
  // Suma de áreas: hay escáneres que guardan la página en varias tiras.
  const pixeles = imagenes.reduce((s, i) => s + (i.width || 0) * (i.height || 0), 0);
  return pixeles ? Math.round(Math.sqrt(pixeles / PULGADAS_CARTA)) : null;
}

/** { ppp, baja, recomendado } de la página 1, o null si no se puede medir (nunca detiene el análisis). */
export async function resolucionEscaneo(buffer) {
  let parser;
  try {
    parser = new PDFParse({ data: new Uint8Array(buffer) });
    const { pages } = await parser.getImage({ first: 1, imageBuffer: false, imageDataUrl: false });
    const ppp = pppDeImagenes(pages[0]?.images);
    return ppp ? { ppp, baja: ppp < PPP_MINIMO, recomendado: PPP_RECOMENDADO } : null;
  } catch (err) {
    console.warn('[dif] No se pudo medir la resolución del escaneo:', err.message);
    return null;
  } finally {
    await parser?.destroy().catch(() => {});
  }
}
