// Catálogo ÚNICO de tipos de documento. Es la fuente de verdad para:
//  - las categorías permitidas en la tabla `documentos` (columna `categoria`),
//  - el selector de evidencias por CCT (Escuelas),
//  - el expediente del beneficiario,
//  - la clasificación y el checklist de Registro por PDF.
// El frontend lo obtiene de GET /api/documentos/catalogo, así que las pantallas
// nunca tienen listas propias que puedan desincronizarse.
// Solo son valores de la columna `categoria`: no implica ningún cambio de esquema.

// Documentos oficiales del padrón: UNA sola categoría, el Expediente Integral de
// Registro, que reúne en un mismo archivo el formato, la somatometría y las
// constancias CURP del alumno y del tutor.
// `criterios`: renglones del checklist que deben cumplirse al registrarlo.
// `requeridos`: columnas de la ficha obligatorias al guardarlo.
export const DOCUMENTOS_PADRON = [
  {
    clave: 'formato_registro', // clave física de `documentos.categoria` (sin cambio de esquema)
    numero: 1,
    etiqueta: 'Expediente Integral de Registro',
    criterios: ['curp_alumno', 'nombre_alumno', 'curp_tutor', 'nombre_tutor', 'escuela_cct', 'peso', 'talla', 'domicilio'],
    requeridos: ['curp', 'nombre', 'apellido_paterno'],
    descripcion:
      'Expediente integral del alumno: Formato de Pre-registro y Registro, somatometría (peso y talla), ' +
      'Constancia CURP del alumno y Constancia CURP del tutor / responsable.',
    // Lo que integra el expediente (se muestra como lista en Escuelas y en el detalle).
    contenido: [
      'Formato de Pre-registro y Registro del alumno',
      'Somatometría (peso y talla)',
      'Constancia CURP del alumno',
      'Constancia CURP del tutor / responsable',
    ],
    nota: 'Se archiva completo en un solo PDF; el sistema identifica cada parte para validar los datos.',
  },
];

// Partes que puede contener el expediente. NO son categorías: sirven para
// reconocer el contenido del PDF (página por página) y cotejar datos, p. ej. la
// CURP del formato contra la de su constancia de RENAPO.
export const COMPONENTES_EXPEDIENTE = [
  { clave: 'formato_registro', numero: 1, etiqueta: 'Formato de Pre-registro y Registro' },
  { clave: 'constancia_curp_alumno', numero: 2, etiqueta: 'Constancia CURP del alumno' },
  { clave: 'constancia_curp_tutor', numero: 3, etiqueta: 'Constancia CURP del tutor / responsable' },
  { clave: 'cedula_padron', numero: 4, etiqueta: 'Cédula Nutricional / Tamizaje' },
];

export function componenteExpediente(clave) {
  return COMPONENTES_EXPEDIENTE.find((c) => c.clave === clave) || null;
}

// Categorías RETIRADAS. Los documentos que ya se guardaron con ellas se conservan
// intactos (se consultan, descargan y pueden quitarse) y se muestran dentro del
// Expediente Integral; ya no aceptan cargas nuevas (no están en CATEGORIAS_BENEFICIARIO
// ni en CATEGORIAS_ESCUELA, así que la API responde 400 al intentar subirlas).
export const CATEGORIAS_HISTORICAS = [
  // Partes que antes se archivaban por separado; hoy van dentro del Expediente Integral.
  { clave: 'constancia_curp_alumno', etiqueta: 'Constancia CURP del Alumno' },
  { clave: 'constancia_curp_tutor', etiqueta: 'Constancia CURP del Tutor' },
  { clave: 'cedula_padron', etiqueta: 'Cédula Nutricional / Tamizaje' },
  // Antiguos documentos complementarios del expediente personal: con el esquema
  // unificado, lo oficial del alumno se concentra en el Expediente Integral.
  { clave: 'acta', etiqueta: 'Acta de Nacimiento Certificada' },
  { clave: 'domicilio', etiqueta: 'Comprobante de Domicilio Vigente' },
  { clave: 'socioeconomico', etiqueta: 'Cuestionario Socioeconómico y Nutricional' },
];

// Evidencias propias del plantel (solo repositorio por CCT).
export const EVIDENCIAS_PLANTEL = [
  { clave: 'recepcion', etiqueta: 'Comprobante de Recepción de Raciones', descripcion: 'Remisiones y sellos de recibido de cajas y leche.' },
  { clave: 'acta_ceap', etiqueta: 'Acta de Asamblea CEAP', descripcion: 'Actas del Comité Escolar de Administración Participativa.' },
  { clave: 'evidencia_foto', etiqueta: 'Evidencia Fotográfica Comedor', descripcion: 'Fotografías de entrega y consumo en el plantel.' },
];

const clavesPadron = DOCUMENTOS_PADRON.map((d) => d.clave);

// El expediente del alumno solo admite el Expediente Integral de Registro.
export const CATEGORIAS_BENEFICIARIO = [...clavesPadron];
// El repositorio del plantel solo guarda evidencias propias del plantel: los expedientes
// de los alumnos se registran en su perfil (Registro por PDF) y se consultan en el
// desglose de alumnos del CCT (GET /api/escuelas/:cct/alumnos).
export const CATEGORIAS_ESCUELA = EVIDENCIAS_PLANTEL.map((d) => d.clave);

export function tipoPadron(clave) {
  return DOCUMENTOS_PADRON.find((d) => d.clave === clave) || null;
}

// Forma pública para el frontend (sin detalles internos de validación del servidor).
export function catalogoPublico() {
  return {
    padron: DOCUMENTOS_PADRON.map(({ clave, numero, etiqueta, criterios, requeridos, descripcion, contenido, nota }) => ({
      clave,
      numero,
      etiqueta,
      etiquetaNumerada: `${numero}. ${etiqueta}`,
      criterios,
      requeridos,
      descripcion,
      ...(contenido ? { contenido, nota } : {}),
    })),
    plantel: EVIDENCIAS_PLANTEL,
    // Se agrupan en el Expediente Integral (categoria del padrón).
    historicas: CATEGORIAS_HISTORICAS.map((c) => ({ ...c, agrupadaEn: DOCUMENTOS_PADRON[0].clave })),
  };
}
