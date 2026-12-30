import { analizarFormatoDifem, esSinDato } from './parserDifemOcr.js';

// "Formato de Registro" del DIFEM en PDF DIGITAL (el que descarga la plataforma, sin
// escanear). Ese PDF guarda primero todas las etiquetas ("Apellido Paterno:", "CURP:"…) y
// después todos los datos, así que su texto corrido no dice qué dato es de qué casilla:
// tras "Apellido Paterno:" viene "Apellido Materno:". Aquí cada dato se une a su etiqueta
// por su POSICIÓN en la hoja (mismo renglón, la etiqueta más cercana a su izquierda) y el
// resultado se entrega al mismo analizador del formato que usan los escaneos.

const MISMO_RENGLON = 4; // puntos; los renglones del formato están a 11 o más
const ES_ETIQUETA = /:\s*$/;

/**
 * Renglones "Etiqueta: dato" de una página, de arriba hacia abajo.
 * @param piezas [{ x, y, texto }] con y creciente hacia arriba (coordenadas PDF)
 */
export function renglonesPorPosicion(piezas) {
  const utiles = piezas.filter((p) => p.texto.trim()).map((p) => ({ ...p, texto: p.texto.trim() }));
  const etiquetas = utiles.filter((p) => ES_ETIQUETA.test(p.texto)).map((p) => ({ ...p, datos: [] }));
  const sueltas = [];
  for (const p of utiles) {
    if (ES_ETIQUETA.test(p.texto)) continue;
    let mejor = null;
    for (const e of etiquetas) {
      if (Math.abs(e.y - p.y) > MISMO_RENGLON || e.x >= p.x) continue;
      if (!mejor || e.x > mejor.x || (e.x === mejor.x && Math.abs(e.y - p.y) < Math.abs(mejor.y - p.y))) mejor = e;
    }
    if (mejor) mejor.datos.push(p);
    else sueltas.push({ ...p, datos: [] }); // títulos de sección y textos sin etiqueta
  }
  return [...etiquetas, ...sueltas]
    .sort((a, b) => b.y - a.y || a.x - b.x)
    .map((r) => {
      const dato = r.datos.sort((a, b) => a.x - b.x).map((d) => d.texto).join(' ');
      return { etiqueta: r.texto, dato, texto: dato ? `${r.texto} ${dato}` : r.texto };
    });
}

const simple = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

// El analizador común quita acentos y eñes, y descarta palabras que en un escaneo serían
// ruido. En un PDF digital el dato es exacto: se conserva como está escrito.
function conDatoExacto(persona, renglones) {
  const exacto = (etiqueta) => {
    const dato = renglones.find((r) => etiqueta.test(simple(r.etiqueta)))?.dato.toUpperCase().replace(/\s+/g, ' ').trim();
    return dato && /[A-ZÑ]{2}/.test(dato) && !esSinDato(simple(dato)) ? { valor: dato, confianza: 100 } : null;
  };
  const originales = new Map(renglones.filter((r) => r.dato).map((r) => [simple(r.dato), r.dato.toUpperCase().replace(/\s+/g, ' ').trim()]));
  return {
    ...persona,
    paterno: exacto(/^APELLIDO PATERNO/),
    materno: exacto(/^APELLIDO MATERNO/),
    nombre: exacto(/^NOMBRE ?\(S\)/),
    domicilio: Object.fromEntries(
      Object.entries(persona.domicilio).map(([k, c]) => [k, c && { ...c, valor: originales.get(c.valor) ?? c.valor }])
    ),
  };
}

/** Datos del formato a partir de sus renglones, o null si no es este formato. */
export function analizarFormatoDigital(renglones, { curpValida }) {
  const lineas = renglones.map(({ texto }) => ({ texto, palabras: texto.split(/\s+/).map((t) => ({ texto: t, confianza: 100 })) }));
  const difem = analizarFormatoDifem(lineas, { curpValida });
  if (!difem) return null;
  const titulos = renglones.map((r) => simple(r.texto));
  const iAlumno = titulos.findIndex((t) => /DATOS DE POSIBLE PERSONA BENEFICIARIA/.test(t));
  const iTutor = titulos.findIndex((t, i) => i > iAlumno && /DATOS DE LA PERSONA RESPONSABLE/.test(t));
  if (iAlumno < 0 || iTutor < 0) return null;
  difem.alumno = conDatoExacto(difem.alumno, renglones.slice(iAlumno, iTutor));
  difem.tutor = conDatoExacto(difem.tutor, renglones.slice(iTutor));
  // Sin nombre y apellido en sus casillas no es este formato: sigue la lectura general.
  return difem.alumno.nombre && difem.alumno.paterno ? difem : null;
}

/** Piezas de texto con su posición, por página. `doc`: documento de pdf.js que abrió pdf-parse. */
export async function piezasDePdf(doc, maxPaginas) {
  const paginas = [];
  for (let n = 1; n <= Math.min(doc?.numPages || 0, maxPaginas); n += 1) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    paginas.push(items.filter((i) => i.str).map((i) => ({ x: i.transform[4], y: i.transform[5], texto: i.str })));
  }
  return paginas;
}
