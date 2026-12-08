import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFParse } from 'pdf-parse';
import { createWorker } from 'tesseract.js';

// OCR de PDFs escaneados (imágenes sin capa de texto) con Tesseract (tesseract.js,
// WebAssembly: no requiere instalar nada en el sistema operativo).
//   1. pdf-parse convierte cada página a PNG (2400 px de ancho: a esa resolución
//      el formato del DIFEM se lee bien).
//   2. Tesseract reconoce el texto en español y devuelve la confianza POR PALABRA,
//      que luego se usa para resaltar los campos dudosos.
// Los datos del idioma español se descargan una sola vez a backend/.cache/tesseract.

const CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.cache/tesseract');
// tesseract.js no crea la carpeta: si falta, la escritura de la caché falla en silencio
// y el idioma (~15 MB) se vuelve a descargar en CADA análisis (más de 2 minutos).
fs.mkdirSync(CACHE_DIR, { recursive: true });
const ANCHO_PX = 2400;

// Un OCR a la vez: cada reconocimiento usa cerca de 150 MB; en paralelo saturaría
// la memoria del servidor. Las peticiones concurrentes esperan su turno.
let cola = Promise.resolve();
function enSerie(tarea) {
  const resultado = cola.then(tarea, tarea);
  cola = resultado.catch(() => {});
  return resultado;
}

function aLineas(data) {
  const lineas = [];
  for (const bloque of data.blocks || []) {
    for (const parrafo of bloque.paragraphs || []) {
      for (const linea of parrafo.lines || []) {
        const palabras = (linea.words || [])
          .map((w) => ({ texto: w.text, confianza: Math.round(w.confidence) }))
          .filter((w) => w.texto.trim());
        if (palabras.length) lineas.push({ texto: palabras.map((w) => w.texto).join(' '), palabras });
      }
    }
  }
  return lineas;
}

/**
 * Deja descargados en caché los datos del español al arrancar la API, para que el
 * primer PDF que se suba no tenga que esperar la descarga. Va en la misma cola que
 * los análisis, así que nunca corre en paralelo con uno.
 */
export function precalentarOcr() {
  if (fs.existsSync(path.join(CACHE_DIR, 'spa.traineddata'))) return Promise.resolve();
  return enSerie(async () => {
    const t0 = Date.now();
    const worker = await createWorker('spa', 1, { cachePath: CACHE_DIR });
    await worker.terminate().catch(() => {});
    console.log(`[dif] OCR listo: idioma español en caché (${Math.round((Date.now() - t0) / 1000)} s)`);
  }).catch((err) => console.warn('[dif] No se pudo precargar el OCR:', err.message));
}

/**
 * Lee por OCR hasta `maxPaginas` (o solo las páginas indicadas en `paginas`, base 1).
 * `suficiente(lineasAcumuladas)` permite detenerse en cuanto ya se tiene lo necesario
 * (en el formato del DIFEM basta la página 1). `ancho` baja la resolución cuando solo
 * se necesitan los títulos (clasificar páginas), que es bastante más rápido.
 */
export function ocrPdf(buffer, { maxPaginas = 3, paginas: soloPaginas = null, ancho = ANCHO_PX, suficiente = () => false } = {}) {
  return enSerie(async () => {
    const t0 = Date.now();
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let worker;
    const paginas = [];
    try {
      const seleccion = soloPaginas?.length ? { partial: soloPaginas } : { first: maxPaginas };
      const { pages } = await parser.getScreenshot({ desiredWidth: ancho, imageBuffer: true, imageDataUrl: false, ...seleccion });
      worker = await createWorker('spa', 1, { cachePath: CACHE_DIR });
      for (const [i, p] of pages.entries()) {
        const { data } = await worker.recognize(Buffer.from(p.data), {}, { blocks: true, text: true });
        paginas.push({ numero: p.pageNumber ?? soloPaginas?.[i] ?? i + 1, confianza: Math.round(data.confidence), lineas: aLineas(data) });
        if (suficiente(paginas.flatMap((pg) => pg.lineas))) break;
      }
    } finally {
      await worker?.terminate().catch(() => {});
      await parser.destroy().catch(() => {});
    }
    return { paginas, ms: Date.now() - t0 };
  });
}
