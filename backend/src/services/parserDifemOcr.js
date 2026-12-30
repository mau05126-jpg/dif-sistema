// Analizador del "Formato de Registro de Posible Persona Beneficiaria" (DIFEM)
// sobre texto obtenido por OCR. Aprovecha la estructura FIJA del formato oficial:
//
//   DATOS DE LA ESCUELA ............ CCT: …  Escuela: …  Grado: …  Grupo: …
//   DATOS DE POSIBLE PERSONA BENEFICIARIA
//     Apellido Paterno: …  Apellido Materno: …  Nombre(s): …  CURP: …
//     Peso: …  Estatura: …
//   DATOS DE LA PERSONA RESPONSABLE DE LA POSIBLE PERSONA BENEFICIARIA
//     Apellido Paterno: …  Apellido Materno: …  Nombre(s): …  CURP: …
//
// El formato tiene dos columnas (datos generales | domicilio) y el OCR las une en
// un mismo renglón ("Apellido Paterno: PÉREZ  Calle: …"), así que cada valor se
// corta donde empieza una etiqueta de la otra columna. Las etiquetas se buscan
// con tolerancia a errores típicos del OCR ("Patemo" por "Paterno", "Pesó").
//
// Cada valor lleva la confianza del OCR (la menor de sus palabras), para que la
// interfaz resalte lo que el operador debe confirmar.

import { CLAVE_INEGI_PROGRAMA, distancia, municipioOficial } from '../catalogos/municipiosEdomex.js';

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
// Tesseract suele partir una palabra justo después de la vocal acentuada ("INÉ S" por
// "INÉS"): se vuelve a unir esa letra suelta (salvo la partícula "Y").
const unirTrasAcento = (s) => s.replace(/([ÁÉÍÓÚ])\s+(?=[A-XZÑ](?![A-ZÑ]))/g, '$1');
const normalizar = (s) =>
  sinAcentos(unirTrasAcento(String(s || '').toUpperCase())).replace(/[“”«»"'|_]/g, ' ').replace(/\s+/g, ' ').trim();

// Dígitos y signos que el OCR pone en lugar de una letra DENTRO de una palabra
// ("INE5"/"INE$" por "INES", "1NES", "R0SA"). Solo se reparan palabras donde las
// letras son mayoría, para no tocar teléfonos, fechas ni claves.
const LETRA_PARECIDA = { 0: 'O', 1: 'I', 3: 'E', 4: 'A', 5: 'S', 6: 'G', 8: 'B', $: 'S', '!': 'I', '€': 'E' };
export function repararLetras(palabra) {
  const letras = (palabra.match(/[A-ZÁÉÍÓÚÜÑ]/g) || []).length;
  const parecidas = [...palabra].filter((c) => LETRA_PARECIDA[c]).length;
  if (!parecidas || letras < 2 || letras <= parecidas || palabra.length > 15) return palabra;
  return [...palabra].map((c) => LETRA_PARECIDA[c] || c).join('');
}

// Etiquetas de la columna derecha (domicilio / otros) donde termina un valor.
// También corta en etiquetas de la MISMA columna, por si el OCR juntó dos renglones
// ("Apellido Paterno: REYES Apellido Materno: MEJIA").
const CORTE =
  /\s(?:AP[EL]{1,3}[I1L]{1,2}DO\b|N[O0]MBRE\s*[(\[{]|CURP\b|PARENTESCO|CALLE|NO[,.]?\s*(?:EXTERIOR|INTERIOR)|ENTRE\s+CALLE|Y\s+CALLE|COLONIA|CODIGO\s+POSTAL|L[AO0]CAL[I1L]DAD|MUNICIPIO|IN[EA]GI|TU(?:RN|M|RM)[OA0]|DIRECCION|TIPO\s+DE|REFERENCIA|TELEFONO|FECHA\s+DE|F\.\s*DE|IDENTIFICACION|GRADO\s*(?:DE|[:;])|GRUPO\b|ESTADO\s+CIVIL|ENTIDAD|SEXO|CORREO|ESTATURA|TALLA|NOMBRE\s+DE|FOLIO|PRIMARIA|PREESCOLAR|SECUNDARIA|ESCUELA\b)\b.*$/;

// Los dos puntos son opcionales: en los escaneos el OCR a menudo los pierde.
const ETIQUETA = {
  // "Apellido Paterno", "Primer Apellido" o solo "Paterno:" cuando el OCR deja
  // ilegible la palabra "Apellido" (visto en escaneos reales: "Xxxxxxxx Patemo:").
  // "Apeliido", "ApelIido", "Apelido": se tolera la L/I doble que el OCR confunde.
  paterno: /\bAP[EL]{1,3}[I1L]{1,2}DO\s+P[A-Z0-9]{4,7}\b\s*[:;.,]*|\bPRIMER\s+AP[EL]{1,3}[I1L]{1,2}DO\b\s*[:;.,]*|\bPA[TI][A-Z]{3,4}\s*[:;]/,
  materno: /\bAP[EL]{1,3}[I1L]{1,2}DO\s+M[A-Z0-9]{4,7}\b\s*[:;.,]*|\bSEGUNDO\s+AP[EL]{1,3}[I1L]{1,2}DO\b\s*[:;.,]*|\bMA[TI][A-Z]{3,4}\s*[:;]/,
  // "Nombre(s):" y lecturas del OCR como "Nombrels):", "Nomore(8)", "Nombre(s):”".
  nombre: /\bN[O0]M[BR8][RB]?E\s*(?:[(\[{]\s*[S58]?\s*[)\]}]?|[LI1]?S\b\)?)\s*[”"*]?\s*[:;]?|\bN[O0]MBRE\s*[:;]/,
  curp: /\bCURP\b\s*[:;]?/,
  // "Peso:", y "Paso:"/"Pesó:" en escaneos (la variante con A exige los dos puntos para
  // no confundirse con un "PASO" de una dirección).
  peso: /\bPES[O0]\b\s*[:;]?|\bPAS[O0]\s*[:;]/,
  talla: /\b(?:ESTATURA|TALLA)\b\s*[:;]?/,
  cct: /\bC\.?\s?C\.?\s?T\b\.?\s*[:;]?/,
  // "Grado:" del bloque de la escuela; nunca "Grado de Estudios" (escolaridad).
  grado: /\bGRAD[O0](?!\s+DE\b)\s*[:;]?/,
  grupo: /\bGRUPO\s*[:;]?/,
  // "Turno:" y sus lecturas en escaneos ("Tumo:", "Tuma:.").
  turno: /\bTU(?:RN|M|RM)[OA0]\s*[:;.]+/,
  // "N. de la Escuela:" ("N.dela Escuela", "Nombre de la Escuela").
  nombreEscuela: /\bN(?:[O0]MBRE)?\s*\.?\s*DE\s*LA\s*ESCUELA\b\s*[:;]?/,
  inegi: /\bIN[EA]G[I1L]\s*[:;]?/,
  sexo: /\bSEX[O0]\s*[:;]?/,
};

// Domicilio (columna derecha del formato). "Localidad:" sin el "Tipo de" que la
// antecede en otra casilla del formato. Toleran lecturas típicas de escaneos de baja
// calidad ("Clanla:" por "Colonia:", "Cale:", "Munícipio;").
const DOMICILIO = {
  calle: /(?<!ENTRE\s)(?<!Y\s)\bCAL{1,2}E\s*[:;]/,
  exterior: /\bEXT[EF]R[I1L]?[O0]R\s*[:;]/,
  colonia: /\bC[O0]?L[O0A]?N[I1L]?[AI]A?\s*[:;]/,
  // "Localidad:" y sus lecturas en escaneos ("Lacalidad", "Locaidad", "Lccalidad",
  // "Localldad"), con o sin los dos puntos; nunca "Tipo de Localidad".
  localidad: /(?<!DE\s)\bL[AOC0]CA[LI1]{1,3}DAD\b\s*[:;]?/,
  // "Otra Referencia:" (cómo llegar al domicilio).
  referencia: /\b(?:OTRA\s+)?REFERENC[I1L]A\s*[:;]/,
  cp: /\bP[O0]STAL\s*[:;]/,
  municipio: /\bMUN[I1L]C[I1L]P[I1L][O0]\s*[:;]/,
};

// "S/D" (sin dato) y sus lecturas por OCR ("5/D", "$/0", "5/0", "SD"): casilla vacía.
// También "SYD": el OCR lee la diagonal como Y. Y las respuestas de "no hay"
// ("Colonia: NO", "N/A", "NINGUNA", "SIN COLONIA"), que tampoco son un dato.
export const esSinDato = (v) => {
  const t = String(v).replace(/[\s|]+$/g, '').trim();
  // "S/C": sin calle, lo usual en las comunidades.
  return /^[S5$]\s*[\/Y]?\s*[D0O]$/.test(t) || /^S\s*\/\s*C$/.test(t) || /^(?:NO|N\s*\/\s*A|NA|NINGUN[AO]|SIN\s+(?:COLONIA|DATO|NUMERO|CALLE))$/.test(t);
};
// Valor tras una etiqueta de la columna derecha: termina donde empieza otra etiqueta.
// "No. Interior" también se lee "Na, Interior" o sin el "No.": cualquier "INTERIOR:" corta.
const FIN_DERECHA =
  /\s(?:N[OA0][,.]?\s*(?:EXTERIOR|INTERIOR)|INTERIOR\s*[:;]|ENTRE\s+CALLE|Y\s+CALLE|COLONIA|CODIGO\s+POSTAL|LOCALIDAD|MUNICIPIO|TIPO\s+DE|REFERENCIA|TELEFONO|ENTIDAD|CORREO|CALLE\s*[:;])\b.*$/;

function buscarDerecha(lineas, etiqueta) {
  for (const linea of lineas) {
    const texto = normalizar(linea.texto);
    const m = texto.match(etiqueta);
    if (!m) continue;
    const valor = texto
      .slice(m.index + m[0].length)
      .replace(FIN_DERECHA, '')
      .replace(/^[\s\-–—:;.,*]+/, '')
      .replace(/[\s,;.!|\-–—_]+$/, '') // también guiones y rayas sueltas al final ("S/D —")
      .trim();
    // "—", vacío o "S/D": casilla sin llenar.
    if (valor && /[A-Z0-9]/.test(valor) && !esSinDato(valor)) return { valor, confianza: confianzaDe(valor, linea) };
  }
  return null;
}

function domicilio(lineas) {
  const d = {};
  for (const [k, re] of Object.entries(DOMICILIO)) d[k] = buscarDerecha(lineas, re);
  if (d.cp && !/^\d{5}$/.test(d.cp.valor.replace(/\s/g, ''))) d.cp = null;
  return d;
}

// Confusiones típicas del OCR, según si en esa posición va letra o dígito.
const A_LETRA = { 0: 'O', 1: 'I', 2: 'Z', 4: 'A', 5: 'S', 6: 'G', 7: 'T', 8: 'B' };
const A_DIGITO = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', J: '1', Z: '2', S: '5', B: '8', G: '6', A: '4', T: '7' };

function corregirPorPosicion(valor, patronPosiciones) {
  return [...valor]
    .map((c, i) => {
      const tipo = patronPosiciones[i];
      if (tipo === 'L' && /\d/.test(c)) return A_LETRA[c] || c;
      if (tipo === 'D' && /[A-Z]/.test(c)) return A_DIGITO[c] || c;
      return c;
    })
    .join('');
}
// CURP: 4 letras, 6 dígitos, sexo, 5 letras, 1 alfanumérico, 1 dígito verificador.
const PATRON_CURP = 'LLLLDDDDDDLLLLLL?D';
// CURP leída por OCR en cualquier texto (p. ej. una constancia de RENAPO): toma los
// grupos de 18 caracteres alfanuméricos y corrige letra/dígito según su posición.
// También une una CURP que el OCR partió en 2 o 3 pedazos ("BAMA950222 MMCRRG07").
export function curpsEnTexto(texto, curpValida) {
  const vistas = new Map();
  // Renglón por renglón: `normalizar` une los espacios (también los saltos de línea).
  for (const renglon of String(texto || '').split('\n').map(normalizar)) {
    const w = renglon.replace(/[^A-Z0-9Ñ ]/g, ' ').split(' ').filter(Boolean);
    for (let i = 0; i < w.length; i += 1) {
      for (let n = 1; n <= 3 && i + n <= w.length; n += 1) {
        const token = w.slice(i, i + n).join('');
        if (token.length > 18) break;
        if (token.length !== 18) continue;
        const c = clave({ valor: token, confianza: 0 }, PATRON_CURP, curpValida);
        if (/^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/.test(c.valor) && !vistas.has(c.valor)) vistas.set(c.valor, c.verificado);
        break;
      }
    }
  }
  return [...vistas].map(([curp, verificado]) => ({ curp, verificado }));
}

/**
 * Consenso entre varias lecturas OCR de la MISMA CURP (casilla del formato, folio de
 * identificación, constancia RENAPO…). Tesseract confunde sobre todo los 2 últimos
 * caracteres (homoclave y dígito verificador: 0/O/D/Q, 5/S, 6/G, 8/B…). Entre las
 * lecturas que comparten los primeros 16 caracteres se prueban solo los caracteres que
 * ALGUNA lectura vio en esas 2 posiciones, y se acepta la combinación que pasa el dígito
 * verificador. Nunca se calcula un dígito que nadie leyó.
 */
export function consensoCurp(lecturas, curpValida) {
  const validas = lecturas.filter((c) => /^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/.test(c || ''));
  const verificada = validas.find((c) => curpValida(c));
  if (verificada) return { curp: verificada, verificado: true, porConsenso: false };
  const grupos = new Map();
  for (const c of validas) grupos.set(c.slice(0, 16), [...(grupos.get(c.slice(0, 16)) || []), c]);
  for (const [base, del] of grupos) {
    if (del.length < 2) continue;
    const pos17 = new Set(del.flatMap((c) => [c[16], A_DIGITO[c[16]], A_LETRA[c[16]]].filter(Boolean)));
    const pos18 = new Set(del.map((c) => c[17]));
    for (const a of pos17) for (const b of pos18) if (curpValida(base + a + b)) return { curp: base + a + b, verificado: true, porConsenso: true };
  }
  return validas.length ? { curp: validas[0], verificado: false, porConsenso: false } : null;
}

// CCT: 2 dígitos, 3 letras, 4 dígitos, 1 letra.
const PATRON_CCT = 'DDLLLDDDDL';

const GRADO_EN_LETRA = { PRIMERO: '1', SEGUNDO: '2', TERCERO: '3', CUARTO: '4', QUINTO: '5', SEXTO: '6' };

// Confianza de un valor = la menor confianza OCR de las palabras que lo forman.
function confianzaDe(valor, linea) {
  const tokens = normalizar(valor).split(' ').filter(Boolean);
  const limpio = (x) => normalizar(x).replace(/[^A-Z0-9Ñ.]/g, '');
  const confs = tokens
    .flatMap((t) => {
      const tl = limpio(t);
      const exacta = linea.palabras.find((p) => limpio(p.texto).includes(tl));
      if (exacta) return [exacta.confianza];
      // Una clave que el OCR partió en varias palabras ("GOPD1 60921 HMC…").
      return linea.palabras.filter((p) => limpio(p.texto).length >= 3 && tl.includes(limpio(p.texto))).map((p) => p.confianza);
    })
    .filter((c) => c !== undefined);
  if (confs.length) return Math.min(...confs);
  const todas = linea.palabras.map((p) => p.confianza);
  return todas.length ? Math.round(todas.reduce((a, b) => a + b, 0) / todas.length) : 0;
}

function valorTras(linea, etiqueta) {
  const texto = normalizar(linea.texto);
  const m = texto.match(etiqueta);
  if (!m) return null;
  return texto
    .slice(m.index + m[0].length)
    .replace(CORTE, '')
    .replace(/^[\s\-–—:;.,*]+/, '')
    .trim();
}

function buscar(lineas, etiqueta, limpiar) {
  for (const linea of lineas) {
    const crudo = valorTras(linea, etiqueta);
    if (crudo === null) continue;
    const valor = limpiar(crudo);
    if (valor) return { valor, confianza: confianzaDe(valor, linea) };
  }
  return null;
}

// Nombres: además de la limpieza por texto, se descartan las palabras de 1 o 2 letras
// que el OCR leyó con poca confianza: son manchas, rayas o casillas del formato
// ("QUIJANO y·58 Ey·14" → "QUIJANO", "JUANA ñ·16 EE·29" → "JUANA"). Las partículas
// reales ("DE", "LA", "Y") se conservan si se leyeron con buena confianza.
const CONFIANZA_MINIMA_PARTICULA = 60;
const CONFIANZA_MINIMA_PALABRA_CORTA = 85;
const PARTICULAS_NOMBRE = new Set(['DE', 'LA', 'Y', 'DA', 'DI', 'DO']);
function buscarNombre(lineas, etiqueta) {
  for (const linea of lineas) {
    const crudo = valorTras(linea, etiqueta);
    if (crudo === null) continue;
    const confianzaPalabra = (w) => {
      const p = linea.palabras.find((x) => repararLetras(normalizar(x.texto)).replace(/[^A-ZÑ]/g, '') === w);
      return p ? p.confianza : 100;
    };
    const limpio = limpiarNombre(crudo);
    if (!limpio) continue;
    const palabras = limpio.split(' ');
    const fiables = palabras.filter((w, i) => {
      if (w.length > 2) return true;
      if (PARTICULAS_NOMBRE.has(w)) return i > 0 && i < palabras.length - 1 && confianzaPalabra(w) >= CONFIANZA_MINIMA_PARTICULA;
      return confianzaPalabra(w) >= CONFIANZA_MINIMA_PALABRA_CORTA;
    });
    const valor = fiables.join(' ');
    if (valor.length >= 2) return { valor, confianza: confianzaDe(valor, linea), ...(fiables.length < palabras.length ? { depurado: true } : {}) };
  }
  return null;
}

// Fecha "DD/MM/AA" o "DD/MM/AAAA" del formato → "AAAA-MM-DD" (lo que guarda la base y
// lo que espera <input type="date">). Un año de 2 dígitos se completa al siglo que no
// quede en el futuro. Solo se usa si la CURP no aporta la fecha.
function limpiarFecha(v) {
  const m = v.replace(/[OQ]/g, '0').replace(/[IL]/g, '1').match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})/);
  if (!m) return null;
  const [d, mes] = [Number(m[1]), Number(m[2])];
  let anio = Number(m[3]);
  if (m[3].length === 2) anio = 2000 + anio > new Date().getFullYear() ? 1900 + anio : 2000 + anio;
  if (mes < 1 || mes > 12 || d < 1 || d > 31) return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, d));
  if (fecha.getUTCMonth() !== mes - 1) return null; // 31/02 y similares
  return `${anio}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const ETIQUETA_NACIMIENTO = /\bNAC[I1L]M[I1L]ENT[O0]\s*[:;]?/;

// Palabras de las casillas y etiquetas del formato que nunca forman parte de un nombre
// ("Identificación Oficial: INE", "Folio", "Acta", "CURP", "Parentesco"…). El OCR las
// arrastra al valor cuando la casilla vecina queda en el mismo renglón.
const PALABRAS_DEL_FORMATO = new Set(
  ('IDENTIFICACION OFICIAL INE IFE ACTA CURP RFC PASAPORTE CREDENCIAL ELECTOR ELECTORAL VOTAR LICENCIA CARTILLA ' +
    'CONSTANCIA FOLIO CLAVE NACIMIENTO FECHA SEXO HOMBRE MUJER EDAD NACIONALIDAD MEXICANO MEXICANA ENTIDAD ' +
    'FEDERATIVA NAC ESTADO CIVIL SOLTERO SOLTERA CASADO CASADA GRADO ESTUDIOS PARENTESCO PADRE MADRE TUTOR ' +
    'TUTORA RESPONSABLE POSIBLE PERSONA BENEFICIARIA BENEFICIARIO DATOS PERSONALES GENERALES APELLIDO APELLIDOS ' +
    'PATERNO MATERNO PRIMER NOMBRE NOMBRES CALLE COLONIA LOCALIDAD MUNICIPIO CODIGO POSTAL EXTERIOR ' +
    'INTERIOR ENTRE TELEFONO CELULAR FIJO CORREO ELECTRONICO RED SOCIAL REFERENCIA OTRA CUAL DOMICILIO ' +
    'CONTACTO FIRMA DISCAPACIDAD TIPO SITUACION LABORAL PROFESION ACTIVIDAD ESCUELA ' +
    // Textos institucionales del formato (avisos del programa y de privacidad).
    'INCORPORACION PROGRAMA SUBSIDIO APOYO APOYOS BIENESTAR DESAYUNO DESAYUNOS ESCOLAR ESCOLARES ALIMENTACION ' +
    'NUTRICION MODALIDAD SISTEMA DESARROLLO INTEGRAL FAMILIA DIF DIFEM SMDIF MUNICIPAL GOBIERNO SOCIAL ' +
    'REGISTRO PADRON SOLICITUD SOLICITANTE RESULTADOS PROTECCION AVISO PRIVACIDAD DOCUMENTOS VISITA SELLO')
    .split(' ')
);
// Lecturas del OCR de las etiquetas más largas ("LDENTIFICACION", "IDENTIFICACIÓN" partida…).
const PALABRA_DEL_FORMATO_RE = /^(?:[I1L]DENT[I1L]F|[I1L]DENTIF|AP[EL]{1,3}[I1L]{1,2}DOS?$|PAT[EI]MO$|MAT[EI]MO$|N[O0]MBRE)/;
const esPalabraDelFormato = (w) => PALABRAS_DEL_FORMATO.has(w) || PALABRA_DEL_FORMATO_RE.test(w);
// "INE"/"IFE" son también lo que queda de "INÉS" cuando el OCR pierde la S final. Solo
// cortan un nombre que ya empezó ("AGUSTINA INE" → "AGUSTINA"); al inicio del valor se
// conservan y se decide con las iniciales de la CURP (extraccionRegistro: depurarConCurp).
export const PALABRAS_AMBIGUAS = new Set(['INE', 'IFE']);

// Limpieza de un nombre o apellido leído por OCR:
//  - Una palabra del formato ANTES del nombre se descarta ("INE REYES" → "REYES").
//  - Una palabra del formato DESPUÉS del nombre marca el inicio de otra casilla: se
//    corta ahí todo lo demás ("REYES IDENTIFICACION OFICIAL INE" → "REYES").
//  - Las letras sueltas no forman parte de un nombre: suelen ser la raya de la columna,
//    una casilla o un guion que el OCR leyó como "A", "I" o "L" ("REYES A" → "REYES").
//    Se conserva la partícula "Y" entre dos palabras ("GOMEZ Y GOMEZ").
//  - Antes de todo se reparan dígitos/signos dentro de una palabra ("INE5" → "INES").
const limpiarNombre = (v) => {
  const w = [];
  const palabras = v.split(/\s+/).map(repararLetras).join(' ');
  for (const x of palabras.replace(/[^A-ZÑ ]/g, ' ').split(/\s+/).filter(Boolean)) {
    if (esPalabraDelFormato(x)) {
      if (w.some((p) => p.length > 1)) break;
      if (!PALABRAS_AMBIGUAS.has(x)) continue;
    }
    w.push(x);
  }
  const t = w.filter((x, i) => x.length > 1 || (x === 'Y' && i > 0 && i < w.length - 1)).join(' ');
  return t.length >= 2 ? t : null;
};

// La clave puede venir partida en varias palabras: se unen hasta completar su largo.
function limpiarClave(patron) {
  return (v) => {
    let token = '';
    for (const w of v.split(' ')) {
      token += w.replace(/[^A-Z0-9]/g, '');
      if (token.length >= patron.length) break;
    }
    return token.length === patron.length ? token : null;
  };
}

function limpiarNumero(v) {
  const token = (v.split(' ')[0] || '').replace(/,/g, '.');
  const corregido = [...token].map((c) => (/[A-Z]/.test(c) ? A_DIGITO[c] || c : c)).join('');
  const m = corregido.match(/\d{1,3}(?:\.\d{1,2})?/);
  return m ? m[0] : null;
}

// Grado escolar: SOLO un número del 1 al 6, escrito con dígito ("3", "3°", "3RO",
// "3ER") o con letra ("TERCERO", también mal leído: "TERGERO", "SEGUNDQ", "PRIMER").
// Cualquier otra cosa (una clave, el "74" del INEGI, restos de otra casilla) no es
// un grado y se descarta: es preferible dejar la casilla vacía que guardar basura.
const GRADO_PALABRAS = { ...GRADO_EN_LETRA, PRIMER: '1', TERCER: '3' };
export function limpiarGrado(v) {
  const t = (v.split(' ')[0] || '').replace(/[°º*.,;:"']+$/g, '');
  const conDigito = t.match(/^([1-6])(?:[°º]|RO|DO|ER|TO|O|A)?$/);
  if (conDigito) return conDigito[1];
  if (!/^[A-Z0-9]{5,9}$/.test(t)) return null;
  const palabra = repararLetras(t);
  let mejor = null;
  for (const [k, n] of Object.entries(GRADO_PALABRAS)) {
    const d = distancia(palabra, k);
    if (d <= (k.length >= 7 ? 2 : 1) && (!mejor || d < mejor.d)) mejor = { n, d };
  }
  return mejor ? mejor.n : null;
}

// Nivel educativo del plantel: impreso junto a la CCT ("CCT: 15DCC0144P PREESCOLAR")
// o, si no se leyó, deducido del tipo de centro en la propia CCT (posiciones 4–5).
const NIVEL_POR_TIPO_CCT = { JN: 'PREESCOLAR', CC: 'PREESCOLAR', PR: 'PRIMARIA', PB: 'PRIMARIA', ES: 'SECUNDARIA', ST: 'SECUNDARIA', TV: 'SECUNDARIA' };
export const GRADO_MAXIMO = { PREESCOLAR: 3, PRIMARIA: 6, SECUNDARIA: 3 };
function nivelDe(lineas, cct) {
  for (const linea of lineas) {
    const m = normalizar(linea.texto).match(/\b(PRE[EF]?SC[O0]LAR|PR[I1L]MAR[I1L]A|SECUNDAR[I1L]A)\b/);
    if (m) return m[1].startsWith('PRE') ? 'PREESCOLAR' : m[1].startsWith('PR') ? 'PRIMARIA' : 'SECUNDARIA';
  }
  return cct ? NIVEL_POR_TIPO_CCT[cct.slice(3, 5)] || null : null;
}

// Turno: solo uno de los turnos oficiales del catálogo de escuelas.
const TURNOS = ['MATUTINO', 'VESPERTINO', 'NOCTURNO', 'DISCONTINUO', 'CONTINUO', 'MIXTO'];
function limpiarTurno(v) {
  const t = repararLetras((v.split(' ').find((w) => /[A-Z]{4,}/.test(w)) || '').replace(/[^A-Z0-9]/g, ''));
  const m = TURNOS.map((k) => ({ k, d: distancia(t, k) })).sort((a, b) => a.d - b.d)[0];
  return t && m.d <= 2 ? m.k : null;
}

// Nombre del plantel tal como está impreso (solo se usa para cotejarlo con el catálogo).
const limpiarNombreEscuela = (v) => {
  const t = v.replace(/[^A-Z0-9Ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= 3 && /[A-Z]{3}/.test(t) ? t : null;
};

// Clave INEGI del municipio (1 a 3 dígitos) → "074".
const limpiarInegi = (v) => {
  const m = v.match(/^(\d{1,3})\b/);
  return m ? m[1].padStart(3, '0') : null;
};

const limpiarSexo = (v) => {
  const t = (v.split(' ')[0] || '').replace(/[^A-Z]/g, '');
  if (distancia(t, 'MUJER') <= 1 || distancia(t, 'FEMENINO') <= 2) return 'Femenino';
  if (distancia(t, 'HOMBRE') <= 1 || distancia(t, 'MASCULINO') <= 2) return 'Masculino';
  return null;
};

// Teléfono: exactamente 10 dígitos (numeración nacional). Se reparan las letras que el
// OCR pone en lugar de un dígito ("55I2537804"), pero solo dentro del primer bloque de
// cifras tras la etiqueta; un número incompleto o con letras de más se descarta.
const TELEFONO_ETIQUETA = /\bTEL[EF]?F?[O0]N[O0]\b\s*(CELULAR|CEL|M[O0]VIL|F[I1L]?J?[O0])?\b[^:;\d]{0,6}[:;.]?/;
function telefonos(lineas) {
  const encontrados = [];
  for (const linea of lineas) {
    const texto = normalizar(linea.texto);
    const m = texto.match(TELEFONO_ETIQUETA);
    if (!m) continue;
    const resto = texto.slice(m.index + m[0].length).replace(/^[\s\-–—:;.,*]+/, '');
    // Palabras seguidas que son cifras (con a lo más una letra parecida a un dígito
    // por cada dos cifras reales), hasta juntar 10: "55 1253 7804", "55I2537804".
    const piezas = [];
    for (const w of resto.split(/[\s\-]+/)) {
      const reales = (w.match(/\d/g) || []).length;
      if (!/^[\dOQDIL|SBZ]+$/.test(w) || reales < 2 * (w.length - reales)) break;
      piezas.push(w);
      if (piezas.join('').length >= 10) break;
    }
    const bloque = piezas.join(' ');
    const digitos = [...piezas.join('')].map((c) => (/\d/.test(c) ? c : c === '|' ? '1' : A_DIGITO[c] || '')).join('');
    if (/^\d{10}$/.test(digitos)) {
      encontrados.push({ valor: digitos, tipo: /CEL|M[O0]VIL/.test(m[1] || '') ? 'celular' : 'fijo', confianza: confianzaDe(bloque.trim(), linea) });
    }
  }
  // El celular primero: es el de contacto directo con el tutor.
  return encontrados.sort((a, b) => (a.tipo === 'celular' ? 0 : 1) - (b.tipo === 'celular' ? 0 : 1));
}

const limpiarGrupo = (v) => {
  const t = (v.split(' ')[0] || '').replace(/[^A-Z]/g, '');
  return t.length === 1 ? t : null;
};

// Lecturas alternativas de una clave leída por OCR: en cada posición se prueban los
// caracteres con los que Tesseract la confunde (la Z final de un CCT sale como 7 o 2,
// la O como 0…). Sirve para cotejar contra un catálogo (el de escuelas) cuando la
// corrección por posición no da una clave existente. Máximo 64 combinaciones.
const LETRAS_DE_DIGITO = { 0: ['O', 'D', 'Q'], 1: ['I', 'L'], 2: ['Z'], 3: ['E'], 4: ['A'], 5: ['S'], 6: ['G'], 7: ['T', 'Z'], 8: ['B'], 9: ['G'] };
const LETRAS_PARECIDAS = { T: ['Z', 'I'], Z: ['T'], O: ['D', 'Q'], D: ['O'], I: ['L', 'T'], L: ['I'], S: ['B'], B: ['S'] };
export function variantesClave(original, patron) {
  let variantes = [''];
  for (let i = 0; i < patron.length; i += 1) {
    const c = original[i] || '';
    let opciones = [c];
    if (patron[i] === 'L') opciones = /\d/.test(c) ? LETRAS_DE_DIGITO[c] || [c] : [c, ...(LETRAS_PARECIDAS[c] || [])];
    else if (patron[i] === 'D' && /[A-Z]/.test(c)) opciones = [A_DIGITO[c] || c];
    variantes = variantes.flatMap((v) => opciones.map((o) => v + o)).slice(0, 64);
  }
  return [...new Set(variantes)];
}

function clave(campo, patron, validar) {
  if (!campo) return null;
  let corregido = corregirPorPosicion(campo.valor, patron);
  // Posición ambigua ('?': en la CURP es dígito si nació antes de 2000 y letra
  // después). Si no valida, se prueba la otra lectura del mismo carácter (O/0, I/1…).
  const i = patron.indexOf('?');
  if (!validar(corregido) && i >= 0) {
    const c = corregido[i];
    const alterno = A_DIGITO[c] || A_LETRA[c];
    const prueba = alterno ? corregido.slice(0, i) + alterno + corregido.slice(i + 1) : null;
    if (prueba && validar(prueba)) corregido = prueba;
  }
  if (patron === PATRON_CURP) corregido = resolverSiglo(corregido, validar);
  return { ...campo, valor: corregido, original: campo.valor, corregido: corregido !== campo.valor, verificado: validar(corregido) };
}

// Posición 17 de la CURP: dígito = nació en 19XX, letra = en 20XX. El OCR confunde
// O/0 y el dígito verificador NO los distingue (ambos dan el mismo), así que se
// decide por la fecha: un nacimiento futuro o de hace más de 100 años es imposible.
function resolverSiglo(curp, validar) {
  const c = curp[16];
  const alterno = A_DIGITO[c] || A_LETRA[c];
  if (!alterno) return curp;
  const prueba = curp.slice(0, 16) + alterno + curp.slice(17);
  if (!validar(prueba)) return curp;
  const anio = (x) => Number((/\d/.test(x[16]) ? '19' : '20') + x.slice(4, 6));
  const actual = new Date().getFullYear();
  const imposible = (x) => anio(x) > actual || actual - anio(x) > 100;
  return imposible(curp) && !imposible(prueba) ? prueba : curp;
}

// Palabras del formato que nunca son parte de un nombre (para el complemento por CURP).
const NO_NOMBRE = new Set(
  ('DATOS DE LA EL LOS DEL Y PERSONA RESPONSABLE POSIBLE BENEFICIARIA BENEFICIARIO APELLIDO PATERNO MATERNO PRIMER SEGUNDO ' +
    'NOMBRE NOMBRES CURP CALLE COLONIA LOCALIDAD MUNICIPIO TELEFONO EXTERIOR INTERIOR ENTRE CODIGO POSTAL FECHA NACIMIENTO ' +
    'REFERENCIA ENTIDAD FEDERATIVA ESTADO CIVIL GRADO ESTUDIOS SEXO PADRE MADRE TUTOR TUTORA MEXICO SIN NUMERO DOMICILIO')
    .split(' ')
);

// La CURP aparece en su casilla y, cuando la identificación es la CURP, también en
// "Folio de Identificación". Se prueban todas y gana la primera que valida (dígito
// verificador); si ninguna valida, la primera legible (queda por confirmar).
const FOLIO_IDENTIFICACION = /\bF[O0]L[I1L][O0]\s+DE\s+[I1L]DENT[I1L]F[I1L]CAC[I1L][O0]N\b\s*[:;]?/;
function curpDeSeccion(lineas, curpValida) {
  const candidatas = [];
  for (const etiqueta of [ETIQUETA.curp, FOLIO_IDENTIFICACION]) {
    for (const linea of lineas) {
      const crudo = valorTras(linea, etiqueta);
      const valor = crudo === null ? null : limpiarClave(PATRON_CURP)(crudo);
      if (valor) candidatas.push(clave({ valor, confianza: confianzaDe(valor, linea) }, PATRON_CURP, curpValida));
    }
  }
  let elegida = candidatas.find((c) => c.verificado) || candidatas[0] || null;
  // Ninguna valida sola: consenso entre la casilla y el folio (homoclave / dígito final).
  if (elegida && !elegida.verificado) {
    const cons = consensoCurp(candidatas.map((c) => c.valor), curpValida);
    if (cons?.verificado) elegida = { ...elegida, valor: cons.curp, verificado: true, corregido: true, porConsenso: true };
  }
  // Todas las lecturas, para el consenso con la Constancia CURP (consensoCurp).
  return elegida ? { ...elegida, lecturas: [...new Set(candidatas.map((c) => c.valor))] } : null;
}

function persona(lineas, { curpValida }) {
  const paterno = buscarNombre(lineas, ETIQUETA.paterno);
  const materno = buscarNombre(lineas, ETIQUETA.materno);
  const nombre = buscarNombre(lineas, ETIQUETA.nombre);
  const nacimiento = buscar(lineas, ETIQUETA_NACIMIENTO, limpiarFecha);
  const curp = curpDeSeccion(lineas, curpValida);
  // Palabras candidatas de la sección (con su confianza), para completar con la CURP
  // una parte del nombre cuya etiqueta no se reconoció.
  // Se descartan el renglón de la CURP y toda palabra con dígitos (claves, fechas,
  // teléfonos), salvo las que solo traen una letra mal leída ("INE5" → "INES").
  const candidatas = lineas
    .filter((l) => !ETIQUETA.curp.test(normalizar(l.texto)))
    .flatMap((l) =>
      l.palabras
        .map((p) => ({ texto: repararLetras(normalizar(p.texto)), confianza: p.confianza }))
        .filter((p) => !/\d/.test(p.texto))
        .map((p) => ({ ...p, texto: p.texto.replace(/[^A-ZÑ]/g, '') }))
        .filter((p) => p.texto.length >= 2 && p.texto.length <= 15 && !NO_NOMBRE.has(p.texto) && !esPalabraDelFormato(p.texto))
    );
  return {
    paterno,
    materno,
    nombre,
    curp,
    nacimiento,
    sexo: buscar(lineas, ETIQUETA.sexo, limpiarSexo),
    telefonos: telefonos(lineas),
    candidatas,
    domicilio: domicilio(lineas),
  };
}

/**
 * @param lineas  [{ texto, palabras: [{ texto, confianza }] }] en orden de lectura
 * @param curpValida  (curp) => boolean (formato + dígito verificador)
 */
export function analizarFormatoDifem(lineas, { curpValida }) {
  const n = lineas.map((l) => normalizar(l.texto));
  const iAlumno = n.findIndex((t) => /POSIBLE PERSONA BENEFICIARIA/.test(t) && /DATOS DE/.test(t) && !/RESPONSABLE/.test(t));
  const iTutor = n.findIndex((t, i) => i > iAlumno && /PERSONA RESPONSABLE/.test(t));
  if (iAlumno < 0) return null; // no es (o no se reconoce) el formato del DIFEM

  // El bloque del tutor termina donde empieza la siguiente copia del formato
  // (en PDFs integrales, la página 2 suele ser el mismo formato llenado a mano).
  // También termina en las firmas y los avisos del pie ("Resultados", "Protección de
  // datos personales"): su texto ("…su incorporación al Programa…") no son datos del
  // tutor y no debe servir para completar un nombre.
  const iFinTutor =
    iTutor < 0
      ? -1
      : n.findIndex((t, i) => i > iTutor && /FORMATO DE REGISTRO|DATOS DE LA ESCUELA|FIRMA\s+DEL|RESULTADOS|PROTECCION\s+DE\s+DATOS/.test(t));
  const escuela = lineas.slice(0, iAlumno);
  const alumno = lineas.slice(iAlumno, iTutor < 0 ? undefined : iTutor);
  const tutor = iTutor < 0 ? [] : lineas.slice(iTutor, iFinTutor < 0 ? undefined : iFinTutor);

  const cctLeido = clave(buscar(escuela, ETIQUETA.cct, limpiarClave(PATRON_CCT)), PATRON_CCT, (v) => /^\d{2}[A-Z]{3}\d{4}[A-Z]$/.test(v));
  // Alternativas para cotejar con el catálogo de escuelas (extraccionRegistro).
  const cct = cctLeido ? { ...cctLeido, alternativas: variantesClave(cctLeido.original, PATRON_CCT) } : null;
  // El Estado de México tiene la clave de entidad 15: una CCT de otra entidad es un
  // dígito mal leído o un documento ajeno al programa.
  if (cct?.verificado && !cct.valor.startsWith('15')) {
    cct.verificado = false;
    cct.otraEntidad = true;
  }

  // DATOS DE LA ESCUELA. El grado debe caber en el nivel del plantel (preescolar 1–3,
  // primaria 1–6, secundaria 1–3); un grado imposible se descarta y se avisa.
  const nivel = nivelDe(escuela, cct?.valor);
  let grado = buscar(escuela, ETIQUETA.grado, limpiarGrado);
  if (grado && nivel && Number(grado.valor) > GRADO_MAXIMO[nivel]) grado = { ...grado, valor: null, fueraDeRango: grado.valor };

  // DATOS DE UBICACIÓN de la escuela: Inegi, Municipio y Localidad del plantel.
  const inegi = buscar(escuela, ETIQUETA.inegi, limpiarInegi);
  const ubicacion = {
    municipio: buscarDerecha(escuela, DOMICILIO.municipio),
    localidad: buscarDerecha(escuela, DOMICILIO.localidad),
    inegi,
    delPrograma: inegi?.valor === CLAVE_INEGI_PROGRAMA,
  };

  return {
    cct,
    nivel,
    nombreEscuela: buscar(escuela, ETIQUETA.nombreEscuela, limpiarNombreEscuela),
    turno: buscar(escuela, ETIQUETA.turno, limpiarTurno),
    grado: grado?.valor ? grado : null,
    gradoFueraDeRango: grado?.fueraDeRango ? { valor: grado.fueraDeRango, nivel } : null,
    grupo: buscar(escuela, ETIQUETA.grupo, limpiarGrupo),
    ubicacion,
    alumno: persona(alumno, { curpValida }),
    peso: buscar(alumno, ETIQUETA.peso, limpiarNumero),
    talla: buscar(alumno, ETIQUETA.talla, limpiarNumero),
    tutor: persona(tutor, { curpValida }),
  };
}
