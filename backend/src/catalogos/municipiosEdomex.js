// Catálogo de los 125 municipios del Estado de México (nombres en mayúsculas y sin
// acentos, como se capturan en el padrón). Sirve para validar el campo "Municipio"
// leído por OCR del Formato de Registro: solo se acepta un valor que corresponda a
// un municipio real; el texto que no se parece a ninguno (manchas, renglones
// vecinos) se descarta en lugar de guardarse como dato.

export const MUNICIPIOS_EDOMEX = [
  'ACAMBAY DE RUIZ CASTANEDA', 'ACOLMAN', 'ACULCO', 'ALMOLOYA DE ALQUISIRAS', 'ALMOLOYA DE JUAREZ',
  'ALMOLOYA DEL RIO', 'AMANALCO', 'AMATEPEC', 'AMECAMECA', 'APAXCO', 'ATENCO', 'ATIZAPAN',
  'ATIZAPAN DE ZARAGOZA', 'ATLACOMULCO', 'ATLAUTLA', 'AXAPUSCO', 'AYAPANGO', 'CALIMAYA', 'CAPULHUAC',
  'COACALCO DE BERRIOZABAL', 'COATEPEC HARINAS', 'COCOTITLAN', 'COYOTEPEC', 'CUAUTITLAN', 'CUAUTITLAN IZCALLI',
  'CHALCO', 'CHAPA DE MOTA', 'CHAPULTEPEC', 'CHIAUTLA', 'CHICOLOAPAN', 'CHICONCUAC', 'CHIMALHUACAN',
  'DONATO GUERRA', 'ECATEPEC DE MORELOS', 'ECATZINGO', 'EL ORO', 'HUEHUETOCA', 'HUEYPOXTLA', 'HUIXQUILUCAN',
  'ISIDRO FABELA', 'IXTAPALUCA', 'IXTAPAN DE LA SAL', 'IXTAPAN DEL ORO', 'IXTLAHUACA', 'JALTENCO', 'JILOTEPEC',
  'JILOTZINGO', 'JIQUIPILCO', 'JOCOTITLAN', 'JOQUICINGO', 'JUCHITEPEC', 'LA PAZ', 'LERMA', 'LUVIANOS',
  'MALINALCO', 'MELCHOR OCAMPO', 'METEPEC', 'MEXICALTZINGO', 'MORELOS', 'NAUCALPAN DE JUAREZ', 'NEXTLALPAN',
  'NEZAHUALCOYOTL', 'NICOLAS ROMERO', 'NOPALTEPEC', 'OCOYOACAC', 'OCUILAN', 'OTUMBA', 'OTZOLOAPAN',
  'OTZOLOTEPEC', 'OZUMBA', 'PAPALOTLA', 'POLOTITLAN', 'RAYON', 'SAN ANTONIO LA ISLA', 'SAN FELIPE DEL PROGRESO',
  'SAN JOSE DEL RINCON', 'SAN MARTIN DE LAS PIRAMIDES', 'SAN MATEO ATENCO', 'SAN SIMON DE GUERRERO',
  'SANTO TOMAS', 'SOYANIQUILPAN DE JUAREZ', 'SULTEPEC', 'TECAMAC', 'TEJUPILCO', 'TEMAMATLA', 'TEMASCALAPA',
  'TEMASCALCINGO', 'TEMASCALTEPEC', 'TEMOAYA', 'TENANCINGO', 'TENANGO DEL AIRE', 'TENANGO DEL VALLE',
  'TEOLOYUCAN', 'TEOTIHUACAN', 'TEPETLAOXTOC', 'TEPETLIXPA', 'TEPOTZOTLAN', 'TEQUIXQUIAC', 'TEXCALTITLAN',
  'TEXCALYACAC', 'TEXCOCO', 'TEZOYUCA', 'TIANGUISTENCO', 'TIMILPAN', 'TLALMANALCO', 'TLALNEPANTLA DE BAZ',
  'TLATLAYA', 'TOLUCA', 'TONANITLA', 'TONATICO', 'TULTEPEC', 'TULTITLAN', 'VALLE DE BRAVO',
  'VALLE DE CHALCO SOLIDARIDAD', 'VILLA DE ALLENDE', 'VILLA DEL CARBON', 'VILLA GUERRERO', 'VILLA VICTORIA',
  'XALATLACO', 'XONACATLAN', 'ZACAZONAPAN', 'ZACUALPAN', 'ZINACANTEPEC', 'ZUMPAHUACAN', 'ZUMPANGO',
];

// Clave INEGI del municipio del programa ("Inegi: 74" en la casilla de ubicación de
// la escuela): 15-074 = San Felipe del Progreso.
export const CLAVE_INEGI_PROGRAMA = '074';
export const MUNICIPIO_PROGRAMA = 'SAN FELIPE DEL PROGRESO';

// Distancia de edición (inserciones, borrados y sustituciones).
export function distancia(a, b) {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = fila[0];
    fila[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const arriba = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = arriba;
    }
  }
  return fila[b.length];
}

// Similitud 0–1 sin espacios (el OCR también parte o une palabras: "SANFELIPE").
export function similitud(a, b) {
  const [x, y] = [a.replace(/\s+/g, ''), b.replace(/\s+/g, '')];
  const largo = Math.max(x.length, y.length);
  return largo ? 1 - distancia(x, y) / largo : 0;
}

const SIMILITUD_MINIMA = 0.8;

/**
 * Municipio oficial correspondiente a un texto leído por OCR, o null si no se
 * parece lo suficiente a ninguno. Se prueban los tramos de palabras que empiezan
 * en la primera palabra (el OCR suele arrastrar al final restos de la casilla o
 * de la raya de la columna: "SAN FELIPE DEL PROGRESO 1", "... PROGRESO |").
 * Los dígitos sueltos dentro de una palabra se leen como la letra parecida
 * ("5AN FEL1PE" → "SAN FELIPE").
 */
export function municipioOficial(texto) {
  const DIGITO_A_LETRA = { 0: 'O', 1: 'I', 4: 'A', 5: 'S', 8: 'B' };
  const palabras = String(texto || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^A-Z0-9Ñ]+/)
    .map((w) => (/[A-Z]/.test(w) ? w.replace(/\d/g, (d) => DIGITO_A_LETRA[d] || d) : w))
    .filter((w) => /[A-Z]/.test(w));
  let mejor = null;
  for (let n = 1; n <= Math.min(palabras.length, 5); n += 1) {
    const tramo = palabras.slice(0, n).join(' ');
    for (const oficial of MUNICIPIOS_EDOMEX) {
      const s = similitud(tramo, oficial);
      if (s >= SIMILITUD_MINIMA && (!mejor || s > mejor.similitud)) mejor = { municipio: oficial, similitud: s };
    }
  }
  return mejor;
}
