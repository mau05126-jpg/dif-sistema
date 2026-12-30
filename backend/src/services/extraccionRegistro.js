import { createHash } from 'node:crypto';
import { PDFParse } from 'pdf-parse';
import { resolucionEscaneo } from './calidadEscaneo.js';
import { analizarFormatoDigital, piezasDePdf, renglonesPorPosicion } from './formatoDigital.js';
import { ocrPdf } from './ocrPdf.js';
import { GRADO_MAXIMO, PALABRAS_AMBIGUAS, analizarFormatoDifem, consensoCurp, curpsEnTexto, repararLetras } from './parserDifemOcr.js';
import { DOCUMENTOS_PADRON, componenteExpediente } from '../catalogos/tiposDocumento.js';
import { MUNICIPIO_PROGRAMA, municipioOficial, similitud } from '../catalogos/municipiosEdomex.js';

// Extracción de datos del "Formato de Registro de Posible Persona Beneficiaria"
// a partir del TEXTO interno de un PDF (PDF digital, llenado en computadora).
//
// Limitación importante: un PDF escaneado (fotos/imágenes de la hoja) no tiene
// capa de texto; en ese caso no se extrae nada y la respuesta lo indica con
// `requiereOcr: true` en lugar de devolver campos vacíos sin explicación.
//
// Este servicio no escribe en la base de datos: produce una propuesta
// (checklist + sugerenciaFicha con columnas físicas de `beneficiarios`) que el
// operador revisa. La persistencia la hace controllers/registroPdfController.js,
// que vuelve a validar con validarFicha() antes de guardar.

const MAX_PAGINAS = 10;
const MIN_CARACTERES_TEXTO = 40; // menos que esto por página ≈ solo imagen

// ---------------------------------------------------------------- CURP -----

const ENTIDADES =
  'AS|BC|BS|CC|CL|CM|CS|CH|DF|DG|GT|GR|HG|JC|MC|MN|MS|NT|NL|OC|PL|QT|QR|SP|SL|SR|TC|TS|TL|VZ|YN|ZS|NE';
export const CURP_RE = new RegExp(
  `\\b[A-Z][AEIOUX][A-Z]{2}\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[HMX](?:${ENTIDADES})[B-DF-HJ-NP-TV-Z]{3}[A-Z\\d]\\d\\b`,
  'g'
);
const DICCIONARIO_CURP = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

// Dígito verificador oficial (RENAPO): suma ponderada de los 17 primeros caracteres.
export function curpDigitoValido(curp) {
  let suma = 0;
  for (let i = 0; i < 17; i += 1) suma += DICCIONARIO_CURP.indexOf(curp[i]) * (18 - i);
  return (10 - (suma % 10)) % 10 === Number(curp[17]);
}

// Fecha y sexo codificados en la propia CURP. La posición 17 distingue siglo:
// dígito = nacido antes de 2000, letra = 2000 en adelante.
export function datosDeCurp(curp) {
  const siglo = /\d/.test(curp[16]) ? '19' : '20';
  const fecha = `${siglo}${curp.slice(4, 6)}-${curp.slice(6, 8)}-${curp.slice(8, 10)}`;
  const sexo = { H: 'Masculino', M: 'Femenino', X: 'No binario' }[curp[10]];
  return { fecha_nacimiento: Number.isNaN(Date.parse(fecha)) ? null : fecha, genero: sexo || null };
}

function edadEn(fechaIso, hoy = new Date()) {
  const n = new Date(`${fechaIso}T00:00:00`);
  let edad = hoy.getFullYear() - n.getFullYear();
  if (hoy.getMonth() < n.getMonth() || (hoy.getMonth() === n.getMonth() && hoy.getDate() < n.getDate())) edad -= 1;
  return edad;
}

// ----------------------------------------------------------- utilidades ----

function normalizar(texto) {
  return texto
    .normalize('NFC')
    .toUpperCase()
    .replace(/[‐-―]/g, '-')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\r/g, '');
}

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

// Palabras que marcan el inicio de otra etiqueta del formato: el nombre termina ahí.
const CORTE_ETIQUETA =
  /\s+(?:CURP|C\.U\.R\.P|FECHA|SEXO|G[EÉ]NERO|EDAD|DOMICILIO|DIRECCI[OÓ]N|CALLE|PARENTESCO|TEL[EÉ]FONO|CELULAR|GRADO|GRUPO|ESCUELA|C\.?C\.?T|PESO|TALLA|ESTATURA|FIRMA|LUGAR|NACIONALIDAD|OCUPACI[OÓ]N|ESCOLARIDAD|ESTADO CIVIL)\b.*$/;

function limpiarNombre(valor) {
  if (!valor) return null;
  const limpio = valor
    .replace(CORTE_ETIQUETA, '')
    .replace(/[^A-ZÁÉÍÓÚÜÑ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const palabras = limpio.split(' ').filter(Boolean);
  return palabras.length >= 2 && limpio.length <= 80 ? limpio : null;
}

function numero(valor) {
  const n = Number(String(valor).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Primera vocal interna (posición 2 de la CURP).
function vocalInterna(apellido) {
  const m = sinAcentos(apellido).slice(1).match(/[AEIOU]/);
  return m ? m[0] : 'X';
}

const NOMBRES_IGNORADOS = new Set(['JOSE', 'J', 'MARIA', 'MA', 'MA.', 'J.']);
const PARTICULAS = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'MC', 'MAC', 'VON', 'VAN']);

// Iniciales que la CURP deriva del nombre: 1ª letra y 1ª vocal interna del
// primer apellido, 1ª letra del segundo apellido y 1ª letra del nombre de pila.
function inicialesCurp({ nombre, paterno, materno }) {
  const p = sinAcentos(paterno).split(' ').filter((w) => !PARTICULAS.has(w));
  const m = sinAcentos(materno || '').split(' ').filter((w) => !PARTICULAS.has(w));
  const nombres = sinAcentos(nombre).split(' ');
  const pila = nombres.length > 1 && NOMBRES_IGNORADOS.has(nombres[0]) ? nombres[1] : nombres[0];
  const ap = p[0] || 'X';
  return `${ap[0]}${vocalInterna(ap)}${(m[0] || 'X')[0]}${pila[0]}`.replace(/Ñ/g, 'X');
}

// Un nombre en texto libre puede venir como "NOMBRE(S) PATERNO MATERNO" o como
// "PATERNO MATERNO NOMBRE(S)". Se prueban ambos órdenes contra la CURP para
// decidir cuál es correcto y devolver el nombre ya separado para la ficha.
function separarNombre(completo, curp) {
  const w = completo.split(' ');
  if (w.length < 2) return null;
  const opciones = [
    { orden: 'nombres-apellidos', nombre: w.slice(0, -2).join(' ') || w[0], paterno: w.at(-2), materno: w.length > 2 ? w.at(-1) : '' },
    { orden: 'apellidos-nombres', paterno: w[0], materno: w.length > 2 ? w[1] : '', nombre: w.slice(w.length > 2 ? 2 : 1).join(' ') },
  ];
  if (w.length === 2) opciones[0] = { orden: 'nombres-apellidos', nombre: w[0], paterno: w[1], materno: '' };
  if (curp) {
    const coincide = opciones.find((o) => o.nombre && inicialesCurp(o) === curp.slice(0, 4));
    if (coincide) return { ...coincide, coincideConCurp: true };
  }
  return { ...opciones[0], coincideConCurp: curp ? false : null };
}

// ------------------------------------------------------------ extractores --

function infoCurp(curp, etiqueta = null) {
  const datos = datosDeCurp(curp);
  return {
    curp,
    digitoValido: curpDigitoValido(curp),
    ...datos,
    edad: datos.fecha_nacimiento ? edadEn(datos.fecha_nacimiento) : null,
    etiqueta,
  };
}

const curpValida = (c) => new RegExp(`^${CURP_RE.source}$`).test(c) && curpDigitoValido(c);

function buscarCurps(texto) {
  const vistas = new Map();
  for (const m of texto.matchAll(CURP_RE)) {
    if (vistas.has(m[0])) continue;
    const curp = m[0];
    const datos = datosDeCurp(curp);
    // Etiqueta cercana (60 caracteres antes) para distinguir alumno/tutor.
    const antes = sinAcentos(texto.slice(Math.max(0, m.index - 60), m.index));
    const etiqueta = /TUTOR|PADRE|MADRE|RESPONSABLE/.test(antes)
      ? 'tutor'
      : /ALUMN|MENOR|NIN[OA]|BENEFICIARI/.test(antes)
        ? 'alumno'
        : null;
    vistas.set(curp, {
      curp,
      digitoValido: curpDigitoValido(curp),
      ...datos,
      edad: datos.fecha_nacimiento ? edadEn(datos.fecha_nacimiento) : null,
      etiqueta,
    });
  }
  return [...vistas.values()];
}

// Asigna alumno y tutor: primero por la etiqueta del formato; si no hay, por
// edad derivada de la CURP (menor de 18 = alumno, 18 o más = tutor).
function asignarCurps(curps) {
  const alumno = curps.find((c) => c.etiqueta === 'alumno') || curps.find((c) => c.etiqueta !== 'tutor' && c.edad !== null && c.edad < 18);
  const tutor = curps.find((c) => c.etiqueta === 'tutor' && c !== alumno) || curps.find((c) => c !== alumno && c.edad !== null && c.edad >= 18);
  return { alumno: alumno || null, tutor: tutor || null };
}

const CCT_RE = /\b\d{2}[A-Z]{3}\d{4}[A-Z]\b/g;

function buscarCcts(texto) {
  return [...new Set([...texto.matchAll(CCT_RE)].map((m) => m[0]))];
}

function buscarPeso(texto) {
  const m = texto.match(/\bPESO\b[^0-9\n]{0,25}(\d{1,3}(?:[.,]\d{1,2})?)\s*(KG|KGS|KILOS?|KILOGRAMOS?)?/);
  if (!m) return null;
  const kg = numero(m[1]);
  return { valor: kg, texto: m[0].trim(), enRango: kg !== null && kg >= 8 && kg <= 150 };
}

function buscarTalla(texto) {
  const m = texto.match(/\b(?:TALLA|ESTATURA)\b[^0-9\n]{0,25}(\d{1,3}(?:[.,]\d{1,2})?)\s*(CM|CMS|CENT[IÍ]METROS?|M|MTS?|METROS?)?\b/);
  if (!m) return null;
  let cm = numero(m[1]);
  const unidad = m[2] || '';
  // "1.25", "1.25 M" -> metros; se convierte a cm como guarda la tabla beneficiarios.
  if (cm !== null && (/^M/.test(unidad) || cm < 3)) cm = Math.round(cm * 1000) / 10;
  return { valor: cm, texto: m[0].trim(), enRango: cm !== null && cm >= 50 && cm <= 220 };
}

// Nombre en un solo renglón tras la etiqueta, o separado en campos
// "PRIMER APELLIDO / SEGUNDO APELLIDO / NOMBRE(S)" dentro del bloque de esa persona.
function buscarNombre(texto, etiquetas) {
  const re = new RegExp(`NOMBRE(?:\\s+COMPLETO)?\\s+(?:DEL?|DE\\s+LA)\\s+(?:${etiquetas})[^:\\n]{0,40}?[:\\-]\\s*([^\\n]{3,100})`);
  const m = sinAcentos(texto).match(re);
  if (m) {
    // Se recupera el tramo con acentos del texto original (misma posición).
    const inicio = m.index + m[0].length - m[1].length;
    const nombre = limpiarNombre(texto.slice(inicio, inicio + m[1].length));
    if (nombre) return nombre;
  }
  // Variante con campos separados dentro del bloque "DATOS ... DEL ALUMNO/TUTOR".
  const bloque = sinAcentos(texto).search(new RegExp(`DATOS\\s+(?:GENERALES\\s+)?(?:DEL?|DE\\s+LA)\\s+(?:${etiquetas})`));
  if (bloque >= 0) {
    const tramo = texto.slice(bloque, bloque + 600);
    // Valor de un campo: letras hasta el fin de renglón o hasta la siguiente etiqueta.
    const campo = (etiqueta) => {
      const m = tramo.match(new RegExp(`${etiqueta}\\s*[:\\-]?\\s*([A-ZÁÉÍÓÚÜÑ ]{2,50})`));
      return (m?.[1] || '')
        .replace(/\s+(?:PRIMER|SEGUNDO|APELLIDO|NOMBRE)\b.*$/, '')
        .replace(CORTE_ETIQUETA, '')
        .trim();
    };
    const pat = campo('(?:PRIMER\\s+APELLIDO|APELLIDO\\s+PATERNO)');
    const mat = campo('(?:SEGUNDO\\s+APELLIDO|APELLIDO\\s+MATERNO)');
    const nom = campo('NOMBRE\\(?S?\\)?');
    if (pat && nom) return limpiarNombre(`${nom} ${pat} ${mat}`);
  }
  return null;
}

// Respaldo para formatos sin etiqueta reconocible (p. ej. la constancia CURP de
// RENAPO, que muestra el nombre sin "Nombre del alumno:"): se busca en cada
// renglón un tramo de 2 a 6 palabras cuyas iniciales coincidan con la CURP.
// La coincidencia con la CURP es lo que evita tomar un texto cualquiera.
function nombrePorCurp(texto, curp) {
  if (!curp) return null;
  for (const renglon of texto.split('\n')) {
    const valor = renglon.includes(':') ? renglon.slice(renglon.indexOf(':') + 1) : renglon;
    // Se reparan dígitos/signos leídos en lugar de una letra ("INE5" → "INES") antes de
    // descartar lo que no es letra: si no, "INES" quedaría en "INE" y pasaría por el
    // nombre correcto, porque conserva la inicial que pide la CURP.
    const palabras = valor
      .replace(CORTE_ETIQUETA, '')
      .split(/\s+/)
      .map(repararLetras)
      .join(' ')
      .replace(/[^A-ZÁÉÍÓÚÜÑ ]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    for (let largo = Math.min(6, palabras.length); largo >= 2; largo -= 1) {
      for (let i = 0; i + largo <= palabras.length; i += 1) {
        const candidato = palabras.slice(i, i + largo).join(' ');
        if (separarNombre(candidato, curp)?.coincideConCurp) return candidato;
      }
    }
  }
  return null;
}

// Clasifica el PDF en una de las 4 opciones oficiales del padrón (catálogo único),
// sin intervención del operador. Primero identifica QUÉ documentos contiene el
// archivo (puede ser un "PDF integral" que junta formato, constancias y cédula) y
// después elige el tipo principal con esta prioridad:
//   1. Formato de Registro  (si viene, es el documento integral y el más completo)
//   2. Constancia CURP       (alumno si alguna CURP es de menor de edad; si no, tutor)
//   3. Cédula Nutricional
// La constancia se distingue entre alumno y tutor por la edad que codifica la CURP.
// Sin ningún título reconocible (p. ej. un escaneo sin texto): clave null.
function clasificar(texto, curps) {
  const t = sinAcentos(texto);
  const tieneFormato = /FORMATO DE REGISTRO|POSIBLE PERSONA BENEFICIARIA/.test(t);
  const constancias = (t.match(/CLAVE UNICA DE REGISTRO DE POBLACION/g) || []).length;
  const tieneCedula = /CEDULA\s+(?:DE\s+)?(?:NUTRICIONAL|TAMIZAJE|SOMATOMETRI)|TAMIZAJE/.test(t);
  const hayMenor = curps.some((c) => c.edad !== null && c.edad < 18);
  const hayAdulto = curps.some((c) => c.edad !== null && c.edad >= 18);

  // Documentos presentes en el archivo, en el orden oficial.
  const presentes = [];
  if (tieneFormato) presentes.push('formato_registro');
  if (constancias && hayMenor) presentes.push('constancia_curp_alumno');
  if (constancias && hayAdulto && (constancias > 1 || !hayMenor)) presentes.push('constancia_curp_tutor');
  if (tieneCedula) presentes.push('cedula_padron');

  let clave = null;
  let motivo;
  if (tieneFormato) {
    clave = 'formato_registro';
    motivo = 'Contiene el Formato de Registro';
  } else if (constancias && (hayMenor || hayAdulto)) {
    clave = hayMenor ? 'constancia_curp_alumno' : 'constancia_curp_tutor';
    const edad = curps.find((c) => (hayMenor ? c.edad < 18 : c.edad >= 18))?.edad;
    motivo = `Constancia CURP de una persona de ${edad} años${hayMenor ? '' : ' (mayor de edad)'}`;
  } else if (tieneCedula) {
    clave = 'cedula_padron';
    motivo = 'Contiene la Cédula Nutricional / Tamizaje';
  } else {
    motivo = constancias
      ? 'Constancia CURP sin una CURP legible'
      : 'No se reconoció el tipo de documento (sin título legible)';
  }

  const incluidos = presentes
    .filter((c) => c !== clave)
    .map((c) => ({ clave: c, etiqueta: componenteExpediente(c).etiqueta }));
  if (incluidos.length) motivo += `; también incluye: ${incluidos.map((i) => i.etiqueta).join(', ')}`;

  const tipo = componenteExpediente(clave);
  return {
    clave,
    confianza: clave ? 'alta' : 'baja',
    motivo,
    automatica: Boolean(clave),
    integral: incluidos.length > 0,
    incluidos,
    numero: tipo?.numero ?? null,
    etiqueta: tipo?.etiqueta ?? null,
  };
}

function buscarGradoGrupo(texto) {
  const grado = texto.match(/\bGRADO\b\s*[:\-]?\s*([1-6])(?!\d)\s*[°º]?/);
  const grupo = texto.match(/\bGRUPO\b\s*[:\-]?\s*([A-Z])\b/);
  return { grado: grado ? grado[1] : null, grupo: grupo ? grupo[1] : null };
}

function buscarTelefono(texto) {
  const m = texto.match(/\b(?:TEL[EÉ]FONO|CELULAR|TEL\.?)\b[^0-9\n]{0,25}((?:\d[\s\-]?){9}\d)(?![\s\-]?\d)/);
  return m ? m[1].replace(/\D/g, '') : null;
}

const ETIQUETAS_ALUMNO = 'ALUMNO|ALUMNA|NINO|NINA|MENOR|BENEFICIARIO|BENEFICIARIA|POSIBLE PERSONA BENEFICIARIA';
const ETIQUETAS_TUTOR = 'PADRE|MADRE|TUTOR|TUTORA|RESPONSABLE';

// ------------------------------------------------ diccionario y validación --

// Columna física de `beneficiarios`  ->  campo lógico de `tbl_beneficiarios`
// (Diccionario de Datos 3FN v2). Solo cambia el nombre, salvo la talla (cm -> m)
// y el nombre, que en la base física está separado en tres columnas.
export function mapearADiccionario(ficha) {
  const nombreCompleto = [ficha.nombre, ficha.apellido_paterno, ficha.apellido_materno].filter(Boolean).join(' ') || null;
  return {
    cct: ficha.escuela_cct ?? null,
    nombre_completo: nombreCompleto,
    curp: ficha.curp ?? null,
    grado: ficha.grado ?? null,
    grupo: ficha.grupo ?? null,
    peso: ficha.peso != null ? Number(ficha.peso) : null,
    talla: ficha.talla != null ? Math.round(Number(ficha.talla)) / 100 : null, // metros, como en el diccionario
    nombre_tutor: ficha.tutor_nombre ?? null,
    curp_tutor: ficha.tutor_curp ?? null,
    telefono_tutor: ficha.tutor_telefono ?? null,
    _nota:
      'Nombres lógicos del Diccionario de Datos. En MySQL se guardan en beneficiarios(escuela_cct, nombre, ' +
      'apellido_paterno, apellido_materno, curp, grado, grupo, peso, talla [cm], tutor_nombre, tutor_curp, tutor_telefono).',
  };
}

// Columnas de `beneficiarios` que el flujo de registro por PDF puede escribir.
export const COLUMNAS_FICHA = [
  'nombre', 'apellido_paterno', 'apellido_materno', 'curp', 'fecha_nacimiento', 'genero', 'municipio', 'direccion',
  'escuela_cct', 'escuela_nombre', 'grado', 'grupo', 'peso', 'talla', 'tutor_nombre', 'tutor_curp', 'tutor_telefono',
];

const LARGO_MAXIMO = { curp: 18, tutor_curp: 18, escuela_cct: 20, grado: 10, grupo: 10, tutor_telefono: 20, genero: 20 };

/**
 * Normaliza y valida una ficha (columnas físicas). Devuelve { ficha, errores }.
 * Acepta la talla en cm o en metros (< 3 se interpreta como metros, como en el
 * diccionario) y la guarda en cm. Nunca confía en que el cliente ya validó.
 */
const MENSAJE_REQUERIDO = {
  nombre: 'nombre: requerido',
  apellido_paterno: 'apellido_paterno: requerido',
  curp: 'curp: requerida para identificar al beneficiario',
};

export function validarFicha(entrada, { requeridos = ['nombre', 'apellido_paterno', 'curp'] } = {}) {
  const ficha = {};
  const errores = [];
  for (const col of COLUMNAS_FICHA) {
    const v = entrada?.[col];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    ficha[col] = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v;
  }
  for (const col of ['curp', 'tutor_curp', 'escuela_cct', 'grupo']) if (ficha[col]) ficha[col] = String(ficha[col]).toUpperCase();
  for (const col of ['nombre', 'apellido_paterno', 'apellido_materno', 'tutor_nombre']) {
    if (ficha[col]) ficha[col] = String(ficha[col]).toUpperCase().slice(0, 255);
  }

  // Obligatorios según el tipo de documento (catálogo único: DOCUMENTOS_PADRON[].requeridos).
  for (const col of requeridos) if (ficha[col] === undefined) errores.push(MENSAJE_REQUERIDO[col] || `${col}: requerido`);
  for (const col of ['curp', 'tutor_curp']) {
    if (!ficha[col]) continue;
    if (!new RegExp(`^${CURP_RE.source}$`).test(ficha[col])) errores.push(`${col}: formato de CURP inválido`);
    else if (!curpDigitoValido(ficha[col])) errores.push(`${col}: dígito verificador incorrecto`);
  }
  if (ficha.curp && ficha.tutor_curp && ficha.curp === ficha.tutor_curp) errores.push('tutor_curp: no puede ser igual a la del alumno');
  if (ficha.escuela_cct && !new RegExp(`^${CCT_RE.source.replace(/\\b/g, '')}$`).test(ficha.escuela_cct)) {
    errores.push('escuela_cct: formato de clave de centro de trabajo inválido');
  }
  if (ficha.peso !== undefined) {
    const kg = numero(ficha.peso);
    if (kg === null || kg < 8 || kg > 150) errores.push('peso: debe estar entre 8 y 150 kg');
    else ficha.peso = Math.round(kg * 10) / 10;
  }
  if (ficha.talla !== undefined) {
    let cm = numero(ficha.talla);
    if (cm !== null && cm < 3) cm *= 100; // llegó en metros (diccionario)
    if (cm === null || cm < 50 || cm > 220) errores.push('talla: debe estar entre 0.50 y 2.20 m (50–220 cm)');
    else ficha.talla = Math.round(cm * 10) / 10;
  }
  if (ficha.tutor_telefono) {
    ficha.tutor_telefono = String(ficha.tutor_telefono).replace(/\D/g, '');
    if (!/^\d{10}$/.test(ficha.tutor_telefono)) errores.push('tutor_telefono: debe tener 10 dígitos');
  }
  if (ficha.grado !== undefined) {
    ficha.grado = String(ficha.grado).replace(/[°º]/g, '').trim();
    if (!/^[1-6]$/.test(ficha.grado)) errores.push('grado: debe ser un número del 1 al 6');
  }
  // Municipio: siempre el nombre oficial de un municipio del Estado de México.
  if (ficha.municipio) {
    const oficial = municipioOficial(ficha.municipio);
    if (oficial) ficha.municipio = oficial.municipio;
    else errores.push('municipio: no corresponde a ningún municipio del Estado de México');
  }
  if (ficha.fecha_nacimiento && Number.isNaN(Date.parse(ficha.fecha_nacimiento))) errores.push('fecha_nacimiento: fecha inválida');
  for (const [col, max] of Object.entries(LARGO_MAXIMO)) {
    if (ficha[col] && String(ficha[col]).length > max) errores.push(`${col}: máximo ${max} caracteres`);
  }
  // Si la CURP es válida, fecha y sexo salen de ella (fuente oficial) cuando no se capturaron.
  if (ficha.curp && curpDigitoValido(ficha.curp)) {
    const d = datosDeCurp(ficha.curp);
    ficha.fecha_nacimiento ??= d.fecha_nacimiento;
    ficha.genero ??= d.genero;
  }
  return { ficha, errores };
}

// --------------------------------------------------------------- servicio --

/**
 * Analiza un PDF (Buffer). `escuelaPorCct(cct)` es opcional: permite cotejar
 * el CCT contra el catálogo `escuelas` sin acoplar este servicio a MySQL.
 */
async function analizarInterno(buffer, { escuelaPorCct } = {}) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  let texto = '';
  let paginas = 0;
  let textosPagina = [];
  let renglones = [];
  try {
    const info = await parser.getInfo();
    const res = await parser.getText({ first: MAX_PAGINAS });
    paginas = info.total ?? res.pages?.length ?? 0;
    texto = res.text || '';
    textosPagina = (res.pages || []).map((pg) => pg.text || '');
    // Texto con su posición, para el formato digital del DIFEM. Si no se puede obtener,
    // sigue la lectura general por texto corrido.
    try {
      renglones = (await piezasDePdf(parser.doc, MAX_PAGINAS)).flatMap(renglonesPorPosicion);
    } catch (err) {
      console.warn('[dif] No se pudo leer la posición del texto del PDF:', err.message);
    }
  } catch {
    throw Object.assign(new Error('No se pudo leer el PDF (archivo dañado o protegido con contraseña)'), { status: 422 });
  } finally {
    await parser.destroy().catch(() => {});
  }

  let util = normalizar(texto)
    .replace(/--\s*\d+\s+OF\s+\d+\s*--/g, ' ') // separadores de página que agrega pdf-parse
    .trim();
  const caracteres = util.replace(/\s+/g, '').length;
  const capaDeTexto = caracteres >= MIN_CARACTERES_TEXTO * Math.max(1, Math.min(paginas, MAX_PAGINAS)) / 2;

  const resultado = {
    paginas,
    paginasAnalizadas: Math.min(paginas, MAX_PAGINAS),
    caracteresDeTexto: caracteres,
    capaDeTexto,
    requiereOcr: !capaDeTexto,
    campos: {},
    checklist: [],
    sugerenciaFicha: {},
    advertencias: [],
  };

  // ---- Escaneo sin texto: OCR + analizador del formato oficial del DIFEM ----
  // PDF digital con el formato del DIFEM: cada dato se toma de su casilla, por su posición.
  let difem = capaDeTexto ? analizarFormatoDigital(renglones, { curpValida }) : null;
  if (difem) util = normalizar(renglones.map((r) => r.texto).join('\n'));
  if (!capaDeTexto && process.env.OCR_HABILITADO !== 'false') {
    resultado.escaneo = await resolucionEscaneo(buffer); // la pantalla avisa si es baja
    try {
      const ocr = await ocrPdf(buffer, {
        maxPaginas: 3,
        // En el formato del DIFEM la página 1 trae todo; se sigue solo si falta lo esencial.
        suficiente: (lineas) => {
          const d = analizarFormatoDifem(lineas, { curpValida });
          return Boolean(d?.alumno.curp?.verificado && d?.alumno.nombre && d?.tutor.nombre);
        },
      });
      const lineas = ocr.paginas.flatMap((pg) => pg.lineas);
      textosPagina = [];
      for (const pg of ocr.paginas) textosPagina[pg.numero - 1] = pg.lineas.map((l) => l.texto).join('\n');
      difem = analizarFormatoDifem(lineas, { curpValida });
      util = normalizar(lineas.map((l) => l.texto).join('\n'));
      resultado.ocr = {
        usado: true,
        formatoDifem: Boolean(difem),
        paginasLeidas: ocr.paginas.length,
        confianzaMedia: ocr.paginas.length ? Math.round(ocr.paginas.reduce((a, pg) => a + pg.confianza, 0) / ocr.paginas.length) : 0,
        ms: ocr.ms,
        campos: {},
        porConfirmar: [],
      };
    } catch (err) {
      console.error('[dif] OCR no disponible:', err.message);
      resultado.ocr = { usado: false, error: 'No se pudo aplicar OCR a este PDF' };
    }
  }

  // ---- CURP ----
  // ---- PDF integral: qué páginas son de qué documento oficial ----
  const porPagina = await clasificarPaginas(buffer, { paginas, textosPagina, escaneado: !capaDeTexto });

  const curps = buscarCurps(util);
  let { alumno: curpAlumno, tutor: curpTutor } = asignarCurps(curps);
  // Si el OCR la leyó pero no valida, igual se muestra (el checklist la marca a revisar).
  const curpDeCasilla = (c, etiqueta, actual) =>
    c?.verificado || (c && !actual && /^[A-Z]{4}\d{6}[A-Z]{6}[A-Z0-9]\d$/.test(c.valor)) ? infoCurp(c.valor, etiqueta) : actual;
  if (difem) {
    curpAlumno = curpDeCasilla(difem.alumno.curp, 'alumno', curpAlumno);
    curpTutor = curpDeCasilla(difem.tutor.curp, 'tutor', curpTutor);
  }
  if (curps.length > 2 && !porPagina.documentos.length) {
    resultado.advertencias.push(`Se encontraron ${curps.length} CURP distintas; verifique la asignación.`);
  }

  // Cotejo con las Constancias CURP incluidas en el mismo PDF: la constancia de
  // RENAPO es la fuente de verdad de la CURP. Si el formato se leyó mal (dígito
  // verificador inválido) se usa la de la constancia; si ambas son válidas y
  // distintas, se avisa para que el operador decida.
  const cotejo = {};
  for (const [rol, clave] of [['alumno', 'constancia_curp_alumno'], ['tutor', 'constancia_curp_tutor']]) {
    const doc = porPagina.documentos.find((d) => d.clave === clave);
    const actual = rol === 'alumno' ? curpAlumno : curpTutor;
    let deConstancia = doc?.curps.find((c) => c.verificado)?.curp;
    let porConsenso = false;
    // La constancia no se leyó completa (lo usual: homoclave o dígito final confundidos,
    // p. ej. 0 por 5): consenso con las lecturas del formato que comparten los mismos
    // 16 primeros caracteres.
    if (doc?.curps.length && !deConstancia) {
      const deLaConstancia = doc.curps.map((c) => c.curp);
      const bases = new Set(deLaConstancia.map((c) => c.slice(0, 16)));
      const delFormato = [...(difem?.[rol]?.curp?.lecturas || []), actual?.curp].filter((c) => c && bases.has(c.slice(0, 16)));
      const cons = consensoCurp([...deLaConstancia, ...delFormato], curpValida);
      if (cons?.verificado) {
        deConstancia = cons.curp;
        porConsenso = true;
      }
    }
    if (!deConstancia) continue;
    let estado;
    if (!actual || !actual.digitoValido) {
      estado = 'tomada_de_constancia';
      if (rol === 'alumno') curpAlumno = infoCurp(deConstancia, 'alumno');
      else curpTutor = infoCurp(deConstancia, 'tutor');
    } else {
      estado = actual.curp === deConstancia ? 'coincide' : 'distinta';
    }
    cotejo[rol] = { estado, constancia: deConstancia, paginas: doc.paginas, porConsenso };
    if (estado === 'distinta') {
      resultado.advertencias.push(
        `La CURP del ${rol} en el formato no coincide con la de su Constancia CURP (pág. ${doc.paginas.join(', ')}). Verifique cuál es la correcta.`
      );
    }
  }
  resultado.cotejoConstancias = cotejo;

  let clasificacion = clasificar(util, curps);
  if (porPagina.documentos.length > 1 || (!clasificacion.clave && porPagina.documentos.length)) {
    clasificacion = clasificacionPorPaginas(porPagina.documentos, clasificacion);
  }
  // Partes reconocidas en el PDF (con sus páginas si es un PDF integral). Solo
  // informan y validan: el archivo se guarda COMPLETO como Expediente Integral.
  resultado.documentosIncluidos = porPagina.documentos.length > 1 ? porPagina.documentos.map(({ curps: _c, texto: _t, ...d }) => d) : [];
  resultado.clasificacion = aExpedienteIntegral(clasificacion, resultado.documentosIncluidos);
  resultado.tipoDocumento = clasificacion.clave;

  // ---- Nombres (cotejados contra las iniciales de su CURP) ----
  // Primero por etiqueta; si no hay etiqueta o no coincide con la CURP, se
  // intenta localizar el nombre por las iniciales de la CURP.
  let nombreAlumno = buscarNombre(util, ETIQUETAS_ALUMNO);
  if (curpAlumno && (!nombreAlumno || !separarNombre(nombreAlumno, curpAlumno.curp)?.coincideConCurp)) {
    nombreAlumno = nombrePorCurp(util, curpAlumno.curp) || nombreAlumno;
  }
  let nombreTutor = buscarNombre(util, ETIQUETAS_TUTOR);
  if (curpTutor && (!nombreTutor || !separarNombre(nombreTutor, curpTutor.curp)?.coincideConCurp)) {
    nombreTutor = nombrePorCurp(util, curpTutor.curp) || nombreTutor;
  }
  // Formato DIFEM por OCR: nombre y apellidos vienen en campos separados.
  // Si solo se leyó parte (p. ej. sin nombre de pila), se precarga lo leído y se marca.
  const nombreDifem = (p) => [p?.nombre?.valor, p?.paterno?.valor, p?.materno?.valor].filter(Boolean).join(' ') || null;
  // En el formato DIFEM cada parte tiene su casilla: no hay que adivinar el orden.
  // Si falta UNA parte del nombre (etiqueta ilegible), se completa con la palabra de
  // la misma sección que haga coincidir las 4 iniciales de la CURP (1ª letra y 1ª
  // vocal interna del paterno, inicial del materno y del nombre). Lo completado
  // siempre queda "por confirmar".
  const completarConCurp = (p, curp) => {
    const faltan = ['nombre', 'paterno', 'materno'].filter((k) => !p?.[k]);
    if (!curp || faltan.length !== 1 || !p.candidatas?.length) return p;
    const usadas = new Set(['nombre', 'paterno', 'materno'].flatMap((k) => (p[k] ? p[k].valor.split(' ') : [])));
    for (const w of p.candidatas) {
      if (usadas.has(w.texto)) continue;
      const prueba = { nombre: p.nombre?.valor || w.texto, paterno: p.paterno?.valor || w.texto, materno: p.materno?.valor || w.texto };
      if (inicialesCurp(prueba) === curp.slice(0, 4)) {
        return { ...p, [faltan[0]]: { valor: w.texto, confianza: w.confianza, complementado: true } };
      }
    }
    return p;
  };
  // "INE"/"IFE" al inicio de una casilla de nombre: puede ser la etiqueta de la
  // identificación que se coló o "INÉS" sin su S. Decide la CURP: se quita solo si así
  // las iniciales coinciden y con ella no.
  const depurarConCurp = (p, curp) => {
    if (!p || !curp) return p;
    const partes = (q) => ({ nombre: q.nombre?.valor || '', paterno: q.paterno?.valor || '', materno: q.materno?.valor || '' });
    const coincide = (q) => Boolean(q.nombre?.valor && q.paterno?.valor) && inicialesCurp(partes(q)) === curp.slice(0, 4);
    if (coincide(p)) return p;
    for (const k of ['nombre', 'paterno', 'materno']) {
      const w = p[k]?.valor?.split(' ') || [];
      if (w.length < 2 || !PALABRAS_AMBIGUAS.has(w[0])) continue;
      const prueba = { ...p, [k]: { ...p[k], valor: w.slice(1).join(' ') } };
      if (coincide(prueba)) return prueba;
    }
    return p;
  };
  if (difem) {
    difem.alumno = depurarConCurp(difem.alumno, curpAlumno?.curp);
    difem.tutor = depurarConCurp(difem.tutor, curpTutor?.curp);
    difem.alumno = completarConCurp(difem.alumno, curpAlumno?.curp);
    difem.tutor = completarConCurp(difem.tutor, curpTutor?.curp);
    nombreAlumno = nombreDifem(difem.alumno) || nombreAlumno;
    nombreTutor = nombreDifem(difem.tutor) || nombreTutor;
  }
  const sepDifem = (p, curp) => {
    if (!p?.nombre || !p?.paterno) return null;
    const partes = { orden: 'formato-difem', nombre: p.nombre.valor, paterno: p.paterno.valor, materno: p.materno?.valor || '' };
    return { ...partes, coincideConCurp: curp ? inicialesCurp(partes) === curp.slice(0, 4) : null };
  };
  let sepAlumno = sepDifem(difem?.alumno, curpAlumno?.curp) || (nombreAlumno ? separarNombre(nombreAlumno, curpAlumno?.curp) : null);
  let sepTutor = sepDifem(difem?.tutor, curpTutor?.curp) || (nombreTutor ? separarNombre(nombreTutor, curpTutor?.curp) : null);

  // Nombre según la Constancia CURP (RENAPO) incluida en el mismo PDF: viene impreso
  // (no a mano) y se coteja con las iniciales de su CURP, así que es más confiable que
  // el formato escaneado (donde el OCR puede cortar o ensuciar el nombre, p. ej.
  // "REYES A MEJIA A"). Si se encuentra, prevalece; si el formato decía otra cosa, se avisa.
  const palabrasDe = (x) => sinAcentos(x || '').split(/\s+/).filter(Boolean).sort().join(' ');
  const nombresDeConstancia = {};
  for (const [rol, claveDoc, curp] of [['alumno', 'constancia_curp_alumno', curpAlumno], ['tutor', 'constancia_curp_tutor', curpTutor]]) {
    const doc = porPagina.documentos.find((d) => d.clave === claveDoc);
    const curpRef = cotejo[rol]?.constancia || (curp?.digitoValido ? curp.curp : null);
    if (!doc?.texto || !curpRef) continue;
    const encontrado = nombrePorCurp(normalizar(doc.texto), curpRef);
    const sep = encontrado ? separarNombre(encontrado, curpRef) : null;
    if (!sep?.coincideConCurp) continue;
    const completo = [sep.nombre, sep.paterno, sep.materno].filter(Boolean).join(' ');
    const leido = rol === 'alumno' ? nombreAlumno : nombreTutor;
    if (leido && palabrasDe(leido) !== palabrasDe(completo)) {
      resultado.advertencias.push(
        `El nombre del ${rol} se tomó de su Constancia CURP (pág. ${doc.paginas.join(', ')}): ${completo}. En el formato se leyó «${leido}».`
      );
    }
    // Aparte de `cotejo` (que solo describe la CURP): no debe dar por verificada una CURP.
    nombresDeConstancia[rol] = completo;
    if (rol === 'alumno') {
      nombreAlumno = completo;
      sepAlumno = { ...sep, orden: 'constancia' };
    } else {
      nombreTutor = completo;
      sepTutor = { ...sep, orden: 'constancia' };
    }
  }

  // ---- CCT (cotejado contra la tabla escuelas) ----
  const ccts = buscarCcts(util);
  if (difem?.cct?.verificado) ccts.unshift(difem.cct.valor);
  let escuela = null;
  let cct = ccts[0] || null;
  if (escuelaPorCct) {
    for (const c of ccts) {
      const e = await escuelaPorCct(c);
      if (e) {
        escuela = e;
        cct = c;
        break;
      }
    }
    // Escaneo: la CCT leída no existe en el catálogo (p. ej. la Z final leída como 7 y
    // corregida a T). Se prueban las lecturas alternativas de los caracteres dudosos; si
    // exactamente UNA existe en el catálogo, se usa y queda "por confirmar".
    if (!escuela && difem?.cct?.alternativas?.length) {
      const enCatalogo = [];
      for (const alt of difem.cct.alternativas) {
        const e = await escuelaPorCct(alt);
        if (e) enCatalogo.push(e);
      }
      if (enCatalogo.length === 1) {
        [escuela] = enCatalogo;
        cct = escuela.cct;
        resultado.advertencias.push(
          `La CCT se leyó como ${difem.cct.valor}, que no existe en el catálogo; se tomó ${escuela.cct} (${escuela.nombre}), ` +
            'la única lectura posible que sí existe. Confírmela con el documento.'
        );
        difem.cct = { ...difem.cct, valor: escuela.cct, corregido: true, porCatalogo: true };
      }
    }
  }

  // ---- Antropometría, grado/grupo y contacto ----
  let peso = buscarPeso(util);
  let talla = buscarTalla(util);
  let { grado, grupo } = buscarGradoGrupo(util);
  if (difem) {
    const num = (c) => (c ? Number(c.valor) : null);
    // El OCR suele perder el punto decimal ("17.0" → "170", "90.0" → "900"): si el valor
    // queda fuera de rango pero dividido entre 10 sí cae en él, se toma esa lectura y el
    // campo queda "por confirmar" (corregido).
    const recuperarDecimal = (valor, min, max) =>
      valor !== null && valor > max && valor / 10 >= min && valor / 10 <= max ? { valor: valor / 10, corregido: true } : { valor, corregido: false };
    if (difem.peso) {
      const { valor: kg, corregido } = recuperarDecimal(num(difem.peso), 8, 150);
      peso = { valor: kg, texto: difem.peso.valor, enRango: kg >= 8 && kg <= 150 };
      if (corregido) difem.peso = { ...difem.peso, valor: String(kg), corregido: true };
    }
    if (difem.talla) {
      let cm = num(difem.talla);
      if (cm !== null && cm < 3) cm = Math.round(cm * 1000) / 10;
      const r = recuperarDecimal(cm, 50, 220);
      cm = r.valor;
      talla = { valor: cm, texto: difem.talla.valor, enRango: cm >= 50 && cm <= 220 };
      if (r.corregido) difem.talla = { ...difem.talla, valor: String(cm), corregido: true };
    }
    // Formato DIFEM: grado y grupo solo de sus casillas del bloque "Datos de la escuela"
    // (ya validados: grado 1–6 dentro del nivel del plantel). Sin respaldo de texto
    // libre, que podría tomar un número de otra casilla.
    grado = difem.grado?.valor || null;
    grupo = difem.grupo?.valor || null;
  }
  // Teléfono del tutor: su casilla (celular primero), luego la del domicilio del alumno.
  const telefonoDifem = difem ? difem.tutor.telefonos[0] || difem.alumno.telefonos[0] || null : null;
  const telefonoTutor = difem ? telefonoDifem?.valor || null : buscarTelefono(util);

  resultado.campos = {
    alumno: { nombre: nombreAlumno, separado: sepAlumno, curp: curpAlumno },
    tutor: { nombre: nombreTutor, separado: sepTutor, curp: curpTutor },
    escuela: {
      cct,
      cctsEncontrados: ccts,
      enCatalogo: escuela ? true : escuelaPorCct ? false : null,
      nombre: escuela?.nombre || null,
      turno: escuela?.turno || null,
      // Lo impreso en "Datos de la escuela" (formato DIFEM), para cotejarlo con el catálogo.
      impreso: difem
        ? {
            nombre: difem.nombreEscuela?.valor || null,
            turno: difem.turno?.valor || null,
            nivel: difem.nivel,
            localidad: difem.ubicacion.localidad?.valor || null,
            inegi: difem.ubicacion.inegi?.valor || null,
          }
        : null,
    },
    peso,
    talla,
  };

  // ---- Checklist para el operador ----
  const item = (campo, etiqueta, valor, validaciones) => {
    const encontrado = valor !== null && valor !== undefined && valor !== '';
    const fallas = validaciones.filter((v) => v.ok === false);
    resultado.checklist.push({
      campo,
      etiqueta,
      encontrado,
      valor: encontrado ? valor : null,
      estado: !encontrado ? 'no_encontrado' : fallas.length ? 'revisar' : 'ok',
      validaciones: validaciones.filter((v) => v.ok !== null),
    });
  };

  item('curp_alumno', 'CURP del alumno', curpAlumno?.curp, [
    { regla: 'Formato oficial de CURP', ok: curpAlumno ? true : null },
    { regla: 'Dígito verificador', ok: curpAlumno ? curpAlumno.digitoValido : null },
    { regla: 'Edad menor de 18 años según la CURP', ok: curpAlumno ? curpAlumno.edad < 18 : null },
    { regla: 'Coincide con su Constancia CURP (RENAPO)', ok: cotejo.alumno ? cotejo.alumno.estado !== 'distinta' : null },
  ]);
  item('nombre_alumno', 'Nombre completo del alumno', nombreAlumno, [
    { regla: 'Iniciales coinciden con la CURP del alumno', ok: sepAlumno?.coincideConCurp ?? null },
    { regla: 'Tomado de su Constancia CURP (RENAPO)', ok: nombresDeConstancia.alumno ? true : null },
  ]);
  item('curp_tutor', 'CURP del tutor', curpTutor?.curp, [
    { regla: 'Formato oficial de CURP', ok: curpTutor ? true : null },
    { regla: 'Dígito verificador', ok: curpTutor ? curpTutor.digitoValido : null },
    { regla: 'Mayor de edad según la CURP', ok: curpTutor ? curpTutor.edad >= 18 : null },
    { regla: 'Coincide con su Constancia CURP (RENAPO)', ok: cotejo.tutor ? cotejo.tutor.estado !== 'distinta' : null },
  ]);
  item('nombre_tutor', 'Nombre del padre, madre o tutor', nombreTutor, [
    { regla: 'Iniciales coinciden con la CURP del tutor', ok: sepTutor?.coincideConCurp ?? null },
    { regla: 'Tomado de su Constancia CURP (RENAPO)', ok: nombresDeConstancia.tutor ? true : null },
  ]);
  item('escuela_cct', 'CCT de la escuela', cct, [
    { regla: 'Formato de clave de centro de trabajo', ok: cct ? true : null },
    { regla: 'Existe en el catálogo de escuelas', ok: cct ? (escuelaPorCct ? Boolean(escuela) : null) : null },
    { regla: 'Clave de entidad 15 (Estado de México)', ok: cct ? cct.startsWith('15') : null },
    // Lo impreso en el formato contra el catálogo: delata una CCT mal leída que, por
    // casualidad, sí existe (p. ej. otra escuela con un dígito distinto).
    {
      regla: 'Nombre de la escuela impreso coincide con el catálogo',
      ok: escuela && difem?.nombreEscuela ? similitud(sinAcentos(escuela.nombre.toUpperCase()), difem.nombreEscuela.valor) >= 0.6 : null,
    },
    { regla: 'Turno impreso coincide con el catálogo', ok: escuela?.turno && difem?.turno ? sinAcentos(escuela.turno.toUpperCase()) === difem.turno.valor : null },
  ]);
  const nivelPlantel = difem?.nivel || (escuela?.nivel ? sinAcentos(escuela.nivel.toUpperCase()) : null);
  item('grado', 'Grado escolar', grado, [
    { regla: 'Número de grado del 1 al 6', ok: grado ? /^[1-6]$/.test(grado) : null },
    {
      regla: `Dentro del nivel ${nivelPlantel ? nivelPlantel.toLowerCase() : 'del plantel'}`,
      ok: grado && GRADO_MAXIMO[nivelPlantel] ? Number(grado) <= GRADO_MAXIMO[nivelPlantel] : null,
    },
  ]);
  if (difem?.gradoFueraDeRango) {
    resultado.advertencias.push(
      `El grado se leyó como «${difem.gradoFueraDeRango.valor}», que no existe en ${difem.gradoFueraDeRango.nivel.toLowerCase()}; capture el grado manualmente.`
    );
  }
  item('tutor_telefono', 'Teléfono del tutor', telefonoTutor, [{ regla: '10 dígitos', ok: telefonoTutor ? /^\d{10}$/.test(telefonoTutor) : null }]);
  item('peso', 'Peso (kg)', peso?.valor, [{ regla: 'Entre 8 y 150 kg', ok: peso ? peso.enRango : null }]);
  // Domicilio del alumno (formato DIFEM): colonia/localidad y municipio del programa.
  const dom = domicilioDeFormato(difem);
  if (dom.municipioIlegible) {
    resultado.advertencias.push(
      `El municipio se leyó como «${dom.municipioIlegible}», que no corresponde a ningún municipio del Estado de México; no se precargó. Captúrelo con el documento.`
    );
  }
  item('domicilio', 'Domicilio del alumno', [dom.direccion, dom.municipio].filter(Boolean).join(' · ') || null, [
    { regla: 'Colonia, barrio o localidad', ok: dom.direccion ? Boolean(dom.colonia || dom.localidad) : null },
    { regla: 'Municipio legible y del catálogo del Estado de México', ok: dom.municipio ? true : dom.municipioIlegible ? false : null },
    { regla: `Municipio ${MUNICIPIO_PROGRAMA}`, ok: dom.municipio ? dom.municipioDelPrograma : null },
    { regla: 'El tutor declara el mismo domicilio', ok: dom.coincideTutor },
  ]);
  item('talla', 'Talla / estatura (cm)', talla?.valor, [{ regla: 'Entre 50 y 220 cm', ok: talla ? talla.enRango : null }]);

  // ---- Propuesta para autocompletar (mismas columnas de `beneficiarios`) ----
  // Solo entran valores que pasaron su validación; lo dudoso queda únicamente en
  // el checklist para que el operador decida.
  const f = resultado.sugerenciaFicha;
  if (sepAlumno) {
    f.nombre = sepAlumno.nombre;
    f.apellido_paterno = sepAlumno.paterno;
    f.apellido_materno = sepAlumno.materno || null;
  }
  if (curpAlumno?.digitoValido) {
    f.curp = curpAlumno.curp;
    f.fecha_nacimiento = curpAlumno.fecha_nacimiento;
    f.genero = curpAlumno.genero;
  }
  // Sin CURP válida: la fecha de nacimiento y el sexo escritos en el formato.
  if (!f.fecha_nacimiento && difem?.alumno?.nacimiento?.valor) f.fecha_nacimiento = difem.alumno.nacimiento.valor;
  if (!f.genero && difem?.alumno?.sexo?.valor) f.genero = difem.alumno.sexo.valor;
  // Con CURP válida, lo escrito en el formato debe coincidir con lo que ella codifica.
  if (curpAlumno?.digitoValido && difem?.alumno) {
    const { nacimiento, sexo } = difem.alumno;
    if (nacimiento?.valor && nacimiento.valor !== curpAlumno.fecha_nacimiento) {
      resultado.advertencias.push(
        `La fecha de nacimiento escrita en el formato (${nacimiento.valor}) no coincide con la de la CURP (${curpAlumno.fecha_nacimiento}); se usó la de la CURP.`
      );
    }
    if (sexo?.valor && curpAlumno.genero && sexo.valor !== curpAlumno.genero) {
      resultado.advertencias.push(`El sexo marcado en el formato (${sexo.valor}) no coincide con el de la CURP (${curpAlumno.genero}); se usó el de la CURP.`);
    }
  }
  if (cct) f.escuela_cct = cct;
  if (escuela) f.escuela_nombre = escuela.nombre;
  if (peso?.enRango) f.peso = peso.valor;
  if (talla?.enRango) f.talla = talla.valor;
  if (nombreTutor) {
    // Si la CURP confirmó que venía "APELLIDOS NOMBRE", se guarda como "NOMBRE APELLIDOS".
    f.tutor_nombre = sepTutor?.coincideConCurp
      ? [sepTutor.nombre, sepTutor.paterno, sepTutor.materno].filter(Boolean).join(' ')
      : nombreTutor;
  }
  if (curpTutor?.digitoValido) f.tutor_curp = curpTutor.curp;
  if (grado) f.grado = grado;
  if (grupo) f.grupo = grupo;
  if (telefonoTutor) f.tutor_telefono = telefonoTutor;
  if (dom.direccion) f.direccion = dom.direccion;
  if (dom.municipio) f.municipio = dom.municipio;
  // Escaneo leído por OCR: también se precargan las claves y medidas que no pasaron
  // su validación, para que el operador solo las confirme (quedan resaltadas y el
  // guardado vuelve a validarlas en el servidor).
  if (difem) {
    if (!f.curp && difem.alumno.curp) f.curp = difem.alumno.curp.valor;
    if (!f.tutor_curp && difem.tutor.curp) f.tutor_curp = difem.tutor.curp.valor;
    if (!f.peso && peso?.valor) f.peso = peso.valor;
    if (!f.talla && talla?.valor) f.talla = talla.valor;
  }

  // ---- Correspondencia con el Diccionario de Datos (tbl_beneficiarios) ----
  // `sugerenciaFicha` usa las columnas FÍSICAS de MySQL (es lo que se guarda).
  // Aquí se expresa lo mismo con los nombres LÓGICOS del diccionario, incluida
  // la talla en metros; en la base física se almacena en cm (DECIMAL(5,1)).
  resultado.mapeoDiccionario = mapearADiccionario(f);

  // ---- OCR: confianza por campo de la ficha; lo dudoso se marca para confirmar ----
  if (difem && resultado.ocr) {
    const UMBRAL = 85;
    const minimo = (...cs) => {
      const v = cs.filter(Boolean).map((c) => c.confianza);
      return v.length ? Math.min(...v) : null;
    };
    const campos = resultado.ocr.campos;
    const poner = (col, confianza, extra = {}) => {
      if (confianza !== null && confianza !== undefined) campos[col] = { confianza, ...extra };
    };
    const a = difem.alumno;
    const t = difem.tutor;
    // motivo: incompleto | completado con la CURP | iniciales distintas a la CURP
    const motivoNombre = (p, sep, partes) =>
      partes.some((k) => !p[k]) ? 'incompleto' : partes.some((k) => p[k]?.complementado) ? 'complementado' : sep?.coincideConCurp === false ? 'iniciales' : null;
    const verificadoNombre = (p, sep) => sep?.coincideConCurp === true && !['nombre', 'paterno', 'materno'].some((k) => p[k]?.complementado);
    poner('nombre', a.nombre?.confianza, { verificado: verificadoNombre(a, sepAlumno), motivo: motivoNombre(a, sepAlumno, ['nombre']) });
    poner('apellido_paterno', a.paterno?.confianza, { verificado: verificadoNombre(a, sepAlumno), motivo: motivoNombre(a, sepAlumno, ['paterno']) });
    poner('apellido_materno', a.materno?.confianza, { verificado: verificadoNombre(a, sepAlumno), motivo: motivoNombre(a, sepAlumno, ['materno']) });
    poner('curp', a.curp?.confianza, { verificado: Boolean(a.curp?.verificado), corregido: Boolean(a.curp?.corregido) });
    poner('tutor_nombre', minimo(t.nombre, t.paterno, t.materno), {
      verificado: verificadoNombre(t, sepTutor),
      motivo: motivoNombre(t, sepTutor, ['nombre', 'paterno']),
      partes: { nombre: Boolean(t.nombre), paterno: Boolean(t.paterno), materno: Boolean(t.materno) },
    });
    poner('tutor_curp', t.curp?.confianza, { verificado: Boolean(t.curp?.verificado), corregido: Boolean(t.curp?.corregido) });
    poner('escuela_cct', difem.cct?.confianza, { verificado: Boolean(escuela) && !difem.cct?.porCatalogo, corregido: Boolean(difem.cct?.corregido) });
    poner('direccion', dom.confianzaDireccion, { verificado: false, ...(dom.direccionInferida ? { corregido: true } : {}) });
    // Municipio: verificado solo si salió de la casilla del alumno y coincide letra por
    // letra con el catálogo; tomado de otra casilla (tutor, escuela, INEGI) o ilegible,
    // se confirma con el documento.
    const municipioDeOtraCasilla = Boolean(dom.municipio) && dom.municipioFuente !== 'alumno';
    if (dom.municipio) {
      poner('municipio', dom.confianzaMunicipio ?? 0, {
        verificado: dom.municipioFuente === 'alumno' && dom.municipioExacto,
        corregido: !dom.municipioExacto,
        ...(municipioDeOtraCasilla ? { motivo: 'inferido', fuente: dom.municipioFuente } : {}),
      });
    } else if (dom.municipioIlegible) {
      poner('municipio', 0, { verificado: false, motivo: 'ilegible', leido: dom.municipioIlegible });
    }
    poner('tutor_telefono', telefonoDifem?.confianza, { verificado: false });
    poner('peso', difem.peso?.confianza, { corregido: Boolean(difem.peso?.corregido) });
    poner('talla', difem.talla?.confianza, { corregido: Boolean(difem.talla?.corregido) });
    poner('grado', difem.grado?.confianza);
    poner('grupo', difem.grupo?.confianza);
    // Se confirma todo lo que no esté verificado por una regla fuerte (dígito
    // verificador, iniciales de la CURP, catálogo) y tenga baja confianza o corrección.
    // Una clave cuya regla sí se pudo aplicar y falló (dígito verificador, iniciales
    // distintas, CCT fuera del catálogo) se confirma siempre.
    const fallo = {
      curp: Boolean(a.curp) && !a.curp.verificado,
      tutor_curp: Boolean(t.curp) && !t.curp.verificado,
      escuela_cct: Boolean(difem.cct) && Boolean(escuelaPorCct) && !escuela,
      nombre: Boolean(campos.nombre?.motivo) || sepAlumno?.coincideConCurp === false,
      apellido_paterno: Boolean(campos.apellido_paterno?.motivo) || sepAlumno?.coincideConCurp === false,
      apellido_materno: Boolean(campos.apellido_materno?.motivo) || sepAlumno?.coincideConCurp === false,
      // Tutor: se confirma si falta una parte, se completó con la CURP o sus iniciales no coinciden.
      tutor_nombre: Boolean(campos.tutor_nombre?.motivo),
      peso: peso ? !peso.enRango : false,
      municipio: dom.municipio ? dom.municipioDelPrograma === false || municipioDeOtraCasilla : Boolean(dom.municipioIlegible),
      talla: talla ? !talla.enRango : false,
    };
    // La CURP que coincide con (o se tomó de) su Constancia CURP de RENAPO ya está verificada.
    for (const [rol, col] of [['alumno', 'curp'], ['tutor', 'tutor_curp']]) {
      if (cotejo[rol] && cotejo[rol].estado !== 'distinta') {
        campos[col] = { ...(campos[col] || { confianza: 100 }), verificado: true, corregido: false, fuente: 'constancia' };
        fallo[col] = false;
      } else if (cotejo[rol]?.estado === 'distinta') {
        fallo[col] = true;
      }
    }
    // El nombre tomado de la Constancia CURP (impreso y cotejado con la CURP) ya está verificado.
    for (const [rol, cols] of [['alumno', ['nombre', 'apellido_paterno', 'apellido_materno']], ['tutor', ['tutor_nombre']]]) {
      if (!nombresDeConstancia[rol]) continue;
      for (const col of cols) {
        campos[col] = { confianza: 100, verificado: true, corregido: false, fuente: 'constancia' };
        fallo[col] = false;
      }
    }
    resultado.ocr.porConfirmar = Object.entries(campos)
      .filter(([col, c]) => fallo[col] || (!c.verificado && (c.confianza < UMBRAL || c.corregido)))
      .map(([col]) => col);
    resultado.ocr.camposLeidos = Object.keys(campos).length;

    const COLUMNA_DEL_CHECK = {
      curp_alumno: ['curp'],
      nombre_alumno: ['nombre', 'apellido_paterno', 'apellido_materno'],
      curp_tutor: ['tutor_curp'],
      nombre_tutor: ['tutor_nombre'],
      escuela_cct: ['escuela_cct'],
      peso: ['peso'],
      talla: ['talla'],
      domicilio: ['direccion', 'municipio'],
      grado: ['grado'],
      tutor_telefono: ['tutor_telefono'],
    };
    for (const item of resultado.checklist) {
      const cols = (COLUMNA_DEL_CHECK[item.campo] || []).filter((c) => campos[c]);
      if (!cols.length || !item.encontrado) continue;
      const conf = Math.min(...cols.map((c) => campos[c].confianza));
      const dudoso = cols.some((c) => resultado.ocr.porConfirmar.includes(c));
      item.ocr = { confianza: conf, porConfirmar: dudoso };
      if (dudoso) {
        item.validaciones.push({ regla: `Lectura OCR confiable (${conf}%)`, ok: false });
        item.estado = 'revisar';
      }
    }
  }

  if (!capaDeTexto) {
    const leidos = resultado.ocr?.camposLeidos || 0;
    resultado.advertencias.push(
      leidos
        ? `PDF escaneado leído con OCR (${leidos} campos). Verifique los campos resaltados antes de guardar.`
        : 'El PDF es un escaneo y el OCR no reconoció los datos del formato: capture la ficha manualmente.'
    );
  }

  // Criterios de verificación de cada una de las 4 opciones oficiales; el resumen
  // se calcula para el tipo detectado (o el del formato completo si no se detectó).
  resultado.criteriosPorTipo = Object.fromEntries(DOCUMENTOS_PADRON.map((d) => [d.clave, d.criterios]));
  // Una parte suelta (p. ej. solo la Constancia CURP) no es categoría del padrón: se
  // usan los criterios del Expediente Integral, que es donde se archiva.
  const criterios = resultado.criteriosPorTipo[clasificacion.clave] || DOCUMENTOS_PADRON[0].criterios || [];
  const aplicables = resultado.checklist.filter((c) => criterios.includes(c.campo));
  resultado.resumen = {
    tipo: clasificacion.clave,
    camposEncontrados: aplicables.filter((c) => c.encontrado).length,
    camposTotales: aplicables.length,
    porRevisar: aplicables.filter((c) => c.estado === 'revisar').map((c) => c.campo),
  };
  return resultado;
}

// ------------------------------------------------ PDF integral por páginas --
// Un expediente escaneado suele venir en UN solo PDF: el Formato de Registro (varias
// páginas), la Constancia CURP del alumno y la del tutor. Cada página se clasifica
// por su título; las páginas sin título se unen al documento anterior. Así cada
// documento oficial se archiva en su propia categoría del expediente.
const TITULO_FORMATO = /FORMATO DE REGISTRO|POSIBLE PERSONA BENEFICIARIA|PERSONA RESPONSABLE/;
const TITULO_CEDULA = /CEDULA\s+(?:DE\s+)?(?:NUTRICIONAL|TAMIZAJE|SOMATOMETRI)|TAMIZAJE/;
const TITULO_CONSTANCIA = /CLAVE UNICA DE REGISTRO DE POBLACION|CONSTANCIA DE LA CLAVE|REGISTRO NACIONAL DE POBLACION|RENAPO/;
const ANCHO_TITULOS_PX = 1400; // basta para leer títulos y la CURP de una constancia

function tipoDePagina(texto) {
  const t = sinAcentos(String(texto || '').toUpperCase());
  if (TITULO_FORMATO.test(t)) return 'formato_registro';
  if (TITULO_CEDULA.test(t)) return 'cedula_padron';
  if (TITULO_CONSTANCIA.test(t)) return 'constancia';
  return null;
}

async function clasificarPaginas(buffer, { paginas, textosPagina, escaneado }) {
  const total = Math.min(paginas, MAX_PAGINAS);
  if (total < 2) return { documentos: [] };
  const textos = [...textosPagina];
  // Escaneo: se leen por OCR (a menor resolución) las páginas que aún no se leyeron.
  const faltan = Array.from({ length: total }, (_, i) => i + 1).filter((n) => textos[n - 1] === undefined);
  if (escaneado && faltan.length && process.env.OCR_HABILITADO !== 'false') {
    try {
      const ocr = await ocrPdf(buffer, { paginas: faltan, ancho: ANCHO_TITULOS_PX });
      for (const pg of ocr.paginas) textos[pg.numero - 1] = pg.lineas.map((l) => l.texto).join('\n');
    } catch (err) {
      console.error('[dif] OCR de páginas no disponible:', err.message);
    }
  }

  const grupos = [];
  for (let n = 1; n <= total; n += 1) {
    let texto = textos[n - 1] || '';
    const tipo = tipoDePagina(texto);
    let curps = tipo === 'constancia' ? curpsEnTexto(texto, curpValida) : [];
    // Constancia escaneada sin CURP válida a la resolución de títulos (1400 px): se
    // relee esa página a resolución completa, donde Tesseract distingue mejor los
    // dígitos finales (0/5/6/8) de la homoclave y del dígito verificador.
    if (tipo === 'constancia' && escaneado && !curps.some((c) => c.verificado)) {
      try {
        const nitida = await ocrPdf(buffer, { paginas: [n] });
        const textoNitido = nitida.paginas[0]?.lineas.map((l) => l.texto).join('\n') || '';
        const otras = curpsEnTexto(textoNitido, curpValida);
        if (otras.length) {
          curps = [...otras, ...curps.filter((c) => !otras.some((o) => o.curp === c.curp))];
          texto = `${textoNitido}\n${texto}`;
        }
      } catch (err) {
        console.error('[dif] Relectura OCR de la constancia no disponible:', err.message);
      }
    }
    const previo = grupos.at(-1);
    // Página sin título: continuación del documento anterior.
    if (!tipo || (tipo === previo?.tipo && tipo !== 'constancia')) {
      if (previo) {
        previo.paginas.push(n);
        previo.textos.push(texto);
      } else grupos.push({ tipo: null, paginas: [n], curps: [], textos: [texto] });
      continue;
    }
    grupos.push({ tipo, paginas: [n], curps, textos: [texto] });
  }

  // Constancia del alumno o del tutor, por la edad que codifica su CURP.
  const documentos = [];
  for (const g of grupos) {
    let clave = g.tipo;
    if (g.tipo === 'constancia') {
      const edad = g.curps.map((c) => edadEn(datosDeCurp(c.curp).fecha_nacimiento || '')).find((e) => Number.isFinite(e));
      if (edad === undefined) clave = documentos.some((d) => d.clave === 'constancia_curp_alumno') ? 'constancia_curp_tutor' : 'constancia_curp_alumno';
      else clave = edad < 18 ? 'constancia_curp_alumno' : 'constancia_curp_tutor';
    }
    if (!clave) continue;
    const mismo = documentos.find((d) => d.clave === clave);
    if (mismo) {
      mismo.paginas.push(...g.paginas);
      mismo.texto += `\n${g.textos.join('\n')}`;
      mismo.curps.push(...g.curps);
    } else {
      // `texto`: lo leído en esas páginas (p. ej. el nombre impreso en la Constancia CURP).
      documentos.push({ clave, etiqueta: componenteExpediente(clave).etiqueta, paginas: [...g.paginas], curps: [...g.curps], texto: g.textos.join('\n') });
    }
  }
  documentos.sort((a, b) => componenteExpediente(a.clave).numero - componenteExpediente(b.clave).numero);
  return { documentos };
}

function clasificacionPorPaginas(documentos, previa) {
  const principal = documentos[0];
  const incluidos = documentos.slice(1).map((d) => ({ clave: d.clave, etiqueta: d.etiqueta, paginas: d.paginas }));
  const tipo = componenteExpediente(principal.clave);
  return {
    ...previa,
    clave: principal.clave,
    confianza: 'alta',
    motivo:
      `PDF integral de ${documentos.reduce((n, d) => n + d.paginas.length, 0)} páginas: ` +
      documentos.map((d) => `${d.etiqueta} (pág. ${d.paginas.join(', ')})`).join('; '),
    automatica: true,
    integral: incluidos.length > 0,
    incluidos,
    numero: tipo.numero,
    etiqueta: tipo.etiqueta,
  };
}

// El padrón tiene una sola categoría: todo lo reconocido se registra como
// Expediente Integral; `componentes` dice qué partes se identificaron.
function aExpedienteIntegral(clasificacion, porPaginas) {
  const expediente = DOCUMENTOS_PADRON[0];
  const partes = porPaginas.length
    ? porPaginas
    : [clasificacion.clave && { clave: clasificacion.clave, etiqueta: clasificacion.etiqueta }, ...clasificacion.incluidos].filter(Boolean);
  return {
    clave: partes.length ? expediente.clave : null,
    confianza: clasificacion.confianza,
    automatica: partes.length > 0,
    motivo: partes.length
      ? `Contiene: ${partes.map((p) => (p.paginas ? `${p.etiqueta} (pág. ${p.paginas.join(', ')})` : p.etiqueta)).join('; ')}`
      : clasificacion.motivo,
    componentes: partes,
    integral: partes.length > 1,
    incluidos: [],
    numero: expediente.numero,
    etiqueta: `${expediente.numero}. ${expediente.etiqueta}`,
  };
}

// ------------------------------------------------ domicilio (formato DIFEM) --
// Municipio: solo se acepta uno del catálogo de los 125 municipios del Estado de
// México (municipiosEdomex.js). Se busca, en este orden, en la casilla del domicilio
// del alumno, en la del tutor (mismo formato, lectura independiente) y en la
// ubicación de la escuela ("Inegi: 74 · Municipio: …"). El texto leído que no
// corresponde a ningún municipio NUNCA se precarga: se informa como ilegible.
function municipioDeFormato(difem, d, t) {
  const fuentes = [
    ['alumno', d.municipio],
    ['tutor', t.municipio],
    ['escuela', difem.ubicacion?.municipio],
  ];
  const ilegibles = [];
  for (const [fuente, leido] of fuentes) {
    if (!leido?.valor) continue;
    const oficial = municipioOficial(leido.valor);
    if (oficial) return { municipio: oficial.municipio, fuente, confianza: leido.confianza, exacto: oficial.similitud === 1, ilegibles };
    ilegibles.push(leido.valor);
  }
  // Ninguna casilla legible, pero la clave INEGI de la escuela es la del programa.
  if (difem.ubicacion?.delPrograma) {
    return { municipio: MUNICIPIO_PROGRAMA, fuente: 'inegi', confianza: difem.ubicacion.inegi.confianza, exacto: false, ilegibles };
  }
  return { municipio: null, fuente: null, confianza: null, exacto: false, ilegibles };
}

function domicilioDeFormato(difem) {
  const vacio = { direccion: null, municipio: null, municipioDelPrograma: null, coincideTutor: null, municipioIlegible: null };
  const d = difem?.alumno?.domicilio;
  if (!d) return vacio;
  const v = (c) => c?.valor?.replace(/\s+/g, ' ').trim() || null;
  const sinNumero = (x) => (x && /^(S\s*\/?\s*N|SN|5\/N|S\/M)$/.test(x) ? 'S/N' : x);
  // Tutor: mismo domicilio si su colonia o localidad coincide con la del alumno.
  const t = difem.tutor?.domicilio || {};
  const clave = (x) => (x || '').replace(/[^A-Z0-9]/g, '');
  const delTutor = [v(t.colonia), v(t.localidad)].filter(Boolean).map(clave);
  const delAlumno = [v(d.colonia), v(d.localidad)].filter(Boolean).map(clave);
  const coincideTutor = delTutor.length && delAlumno.length ? delTutor.some((x) => delAlumno.some((y) => x.includes(y) || y.includes(x))) : null;

  // Cada casilla del alumno se coteja con la misma casilla del tutor (el formato las
  // repite). En escaneos de baja calidad eso permite:
  //  - completar una letra que el OCR cortó en el borde de la columna ("LAS PRESA" → "LAS PRESAS");
  //  - tomar del tutor una casilla ilegible del alumno, si ambos declaran el mismo domicilio;
  //  - subir la confianza cuando las dos lecturas, independientes, coinciden.
  // Si las dos lecturas difieren (p. ej. el C.P.), se conserva la del alumno.
  //  - Casilla del alumno ilegible o vacía: se toma la del tutor salvo que se sepa que
  //    viven en otro domicilio (coincideTutor === false). Sin colonia ni localidad del
  //    alumno no hay con qué comparar, y el formato pide al tutor el mismo domicilio
  //    del alumno, así que también se toma (y la dirección queda "por confirmar").
  const cotejar = (a, b) => {
    if (!b) return a;
    if (!a) return coincideTutor !== false ? { ...b, deTutor: true } : null;
    const [va, vb] = [v(a), v(b)];
    if (clave(va) === clave(vb)) return { ...a, confianza: Math.max(a.confianza, b.confianza) };
    if (vb.startsWith(va) && vb.length - va.length <= 2) return { ...b, confianza: Math.max(a.confianza, b.confianza) };
    return a;
  };
  const c = Object.fromEntries(['calle', 'exterior', 'colonia', 'localidad', 'cp', 'referencia'].map((k) => [k, cotejar(d[k], t[k])]));
  // Última opción para la localidad: la de la ubicación de la escuela (en las
  // comunidades rurales el alumno estudia en su misma localidad). Queda por confirmar.
  if (!c.localidad && difem.ubicacion?.localidad) c.localidad = { ...difem.ubicacion.localidad, deEscuela: true };

  // La dirección SIEMPRE lleva todo lo que el formato sí trae, aunque la calle sea
  // "S/D": en las comunidades del municipio lo usual es no tener calle ni número, y
  // la localidad, la colonia o barrio, el C.P. y la referencia son lo que ubica el
  // domicilio. Ej.: "LOC. GUADALUPE COTE, C.P. 50640, REF. A 300 M DE LA ESCUELA".
  const calle = sinNumero(v(c.calle));
  const exterior = sinNumero(v(c.exterior));
  const colonia = v(c.colonia);
  const localidad = v(c.localidad);
  const referencia = v(c.referencia);
  const cp = v(c.cp);
  // "BARRIO LAS PRESAS" ya dice qué es; un nombre suelto se marca como colonia.
  const conTipo = (x) => (/^(?:COL(?:ONIA)?|BARRIO|BO|FRACC(?:IONAMIENTO)?|EJIDO|PARAJE|MANZANA|SECCION|RANCHERIA|UNIDAD)\b/.test(x) ? x : `COL. ${x}`);
  const contiene = (a, b) => Boolean(a && b) && clave(a).includes(clave(b));
  const partes = [
    calle && calle !== 'S/N' && `CALLE ${calle}${exterior && exterior !== 'S/N' ? ` NO. ${exterior}` : ' S/N'}`,
    colonia && !contiene(localidad, colonia) && conTipo(colonia),
    // Si se llaman igual, se conserva la localidad (la colonia ya se omitió arriba).
    localidad && (clave(colonia) === clave(localidad) || !contiene(colonia, localidad)) && `LOC. ${localidad}`,
    cp && `C.P. ${cp}`,
  ].filter(Boolean);
  // La referencia solo cuando no hay calle (es entonces lo que permite encontrar la casa)
  // y sin pasar del largo de la columna: se recorta antes que perder la localidad o el C.P.
  if (referencia && !partes.some((p) => p.startsWith('CALLE'))) {
    const base = partes.join(', ');
    const disponible = 255 - base.length - (base ? 2 : 0) - 'REF. '.length;
    if (disponible >= 15) partes.push(`REF. ${referencia.slice(0, disponible).trim()}`);
  }
  const mun = municipioDeFormato(difem, d, t);
  // Confianza de la dirección: solo de las casillas que sí entraron (las "S/D" no cuentan).
  const confs = Object.values(c).filter(Boolean).map((x) => x.confianza);
  return {
    direccion: partes.length ? partes.join(', ').slice(0, 255) : null,
    // Alguna parte salió de la casilla del tutor o de la escuela: por confirmar.
    direccionInferida: Object.values(c).some((x) => x?.deTutor || x?.deEscuela),
    colonia,
    localidad,
    // Siempre con su nombre oficial del catálogo, aunque el OCR lo leyera con variaciones.
    municipio: mun.municipio,
    municipioDelPrograma: mun.municipio ? mun.municipio === MUNICIPIO_PROGRAMA : null,
    // De dónde salió (alumno | tutor | escuela | inegi): lo que no viene de la casilla
    // del alumno, o no coincidió letra por letra, queda "por confirmar".
    municipioFuente: mun.fuente,
    municipioExacto: mun.exacto,
    // Texto leído que no corresponde a ningún municipio (no se precarga).
    municipioIlegible: mun.municipio ? null : mun.ilegibles[0] || null,
    coincideTutor,
    confianzaDireccion: confs.length ? Math.min(...confs) : null,
    confianzaMunicipio: mun.confianza ?? null,
  };
}

// El guardado (registro-pdf) vuelve a analizar el mismo archivo en el servidor. Con
// OCR eso tardaría otros ~10 s, así que se reutiliza el resultado por huella SHA-256
// durante 15 minutos (máx. 20 archivos en memoria). Solo se guarda lo obtenido por OCR.
const CACHE_TTL_MS = 15 * 60 * 1000;
const cacheAnalisis = new Map();

export async function analizarFormatoRegistro(buffer, opciones = {}) {
  const clave = createHash('sha256').update(buffer).digest('hex');
  const previo = cacheAnalisis.get(clave);
  if (previo && Date.now() - previo.t < CACHE_TTL_MS) return structuredClone(previo.resultado);

  const resultado = await analizarInterno(buffer, opciones);
  if (resultado.ocr?.usado) {
    cacheAnalisis.set(clave, { t: Date.now(), resultado });
    if (cacheAnalisis.size > 20) cacheAnalisis.delete(cacheAnalisis.keys().next().value);
  }
  return structuredClone(resultado);
}
