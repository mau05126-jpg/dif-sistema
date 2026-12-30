import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Tema único de los documentos del sistema (PDF y, en lo que aplica, Excel).
// Cambiar un color, tamaño o margen aquí lo cambia en todos los reportes y listados.

export const MM = 72 / 25.4; // puntos por milímetro

const DIR_ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets');

export const TEMA = {
  institucion: {
    ayuntamiento: 'Ayuntamiento de San Felipe del Progreso 2025-2027',
    dif: 'Sistema Municipal DIF',
    difCompleto: 'Sistema Municipal DIF de San Felipe del Progreso',
    programa: 'Programa de Desayunos Escolares',
  },

  // Logos (PNG con fondo transparente). Rutas armadas desde este archivo: funcionan en el VPS.
  logos: {
    dif: path.join(DIR_ASSETS, 'logo_dif_sin_evolution.png'), // 266×158 px
    // Escudo recortado: el original (logo_ayuntamiento_transparente.png, 91×103 px) trae
    // rasterizada la leyenda "AYUNTAMIENTO DE SAN FELIPE DEL PROGRESO 2025 - 2027"; aquí se
    // quitó y el nombre va una sola vez como texto real en el encabezado.
    escudo: path.join(DIR_ASSETS, 'escudo_ayuntamiento_sin_texto.png'), // 91×92 px
    proporcionDif: 266 / 158, // ancho / alto
    proporcionEscudo: 91 / 92,
  },
  // Escudo a 1.8 cm (baja resolución: no se agranda más); el DIF, solo en la esquina, a 2 cm.
  logo: { alto: 18 * MM, altoDif: 20 * MM },

  pagina: {
    tamano: 'A4',
    // Contenido a 10 mm del borde. Abajo, además, el pie.
    margen: { lateral: 10 * MM, superior: 10 * MM, inferior: 10 * MM + 26 },
    pie: { alto: 26 }, // dos renglones: padrón al corte / total del reporte, y folio + página
    // Hoja horizontal si hay más de 6 columnas o alguna de texto largo.
    maxColumnasVertical: 6,
    verticales: new Set(['REP-GRD-02', 'REP-LOC-04']), // columnas cortas: caben más renglones en vertical
  },
  borde: {
    fila: { grosor: 0.3, color: '#CCCCCC' }, // entre renglones (sin líneas verticales)
  },

  // Fuentes incrustadas en el PDF (Liberation 2.1.5, licencia SIL OFL 1.1, en assets/fonts):
  // Liberation Sans para todo el documento (mismas métricas que Arial/Helvetica) y
  // Liberation Mono para la CURP. Al ir incrustadas, el PDF se ve igual en cualquier lector.
  // El Excel usa Arial, que tiene las mismas métricas que Liberation Sans.
  archivosFuente: {
    Sans: path.join(DIR_ASSETS, 'fonts', 'LiberationSans-Regular.ttf'),
    'Sans-Bold': path.join(DIR_ASSETS, 'fonts', 'LiberationSans-Bold.ttf'),
    'Sans-Italic': path.join(DIR_ASSETS, 'fonts', 'LiberationSans-Italic.ttf'),
    Mono: path.join(DIR_ASSETS, 'fonts', 'LiberationMono-Regular.ttf'),
  },
  fuente: { normal: 'Sans', negrita: 'Sans-Bold', cursiva: 'Sans-Italic', mono: 'Mono', excel: 'Arial' },
  // Escala tipográfica fija.
  tamano: { titulo: 17, institucion: 15, lema: 9.5, subtitulo: 9, encabezadoTabla: 9, texto: 8.5, nota: 7.5, marcaAgua: 72 },

  color: {
    primario: '#69002D', // guinda institucional
    primarioSuave: '#F4ECEF',
    texto: '#1F1F1F',
    secundario: '#4D5257',
    estado: '#3A3F44', // "Sí" / "No"
    linea: '#9AA0A6',
    lineaSuave: '#D0D4D8',
    zebra: '#F3F4F6',
    vacioTexto: '#6B7178',
    blanco: '#FFFFFF',
  },
  // Insignias de "Estado de registro". El texto completo las distingue sin color; además,
  // cada una tiene un contorno distinto (sólido, guiones, puntos) para impresión en gris.
  insignias: {
    'Registro completo': { fondo: '#E3F3E8', borde: '#2F7D4A', texto: '#1D6B36', patron: 'solido' }, // verde
    'Documentación entregada': { fondo: '#E4EDFB', borde: '#2F5FA8', texto: '#1F4E9A', patron: 'guiones' }, // azul
    Preregistro: { fondo: '#FDF1D6', borde: '#9A6A00', texto: '#7A5200', patron: 'puntos' }, // ámbar
    otro: { fondo: '#ECEDEF', borde: '#6B7178', texto: '#3A3F44', patron: 'solido' }, // p. ej. Baja
  },

  linea: { franja: 3, regla: 0.5, fila: 0.35, caja: 0.6 },
  espacio: { xs: 3, s: 6, m: 10, l: 14 },
  celda: { rellenoX: 3.5, rellenoY: 4 }, // renglones con aire (sin caja alrededor)
  cifras: { alto: 36, numero: 13 }, // franja de cifras clave bajo el encabezado de la página 1
  aviso: { fondo: '#FDF1D6', borde: '#9A6A00', texto: '#7A5200' }, // advertencia sobre los datos
  banda: { filete: 2 }, // encabezado reducido de las páginas siguientes
  compacto: { alto: 26 }, // encabezado de una línea en las páginas 2 en adelante

  vacio: '—', // celda sin dato (una nota al final lo explica)
  sinDato: 'Sin dato', // el mismo caso, como renglón de un desglose
  // Documentos con CURP (listados nominales): al pie de cada hoja del PDF y en el Excel.
  confidencial: 'CONFIDENCIAL: contiene datos personales de menores. Uso exclusivo del programa.',
  // Columnas de texto largo: nunca se recortan (el renglón crece); ceden ancho a las
  // columnas cuyo mínimo (CCT, turno…) no cabe en los anchos del formato.
  columnasLimitadas: new Set(['Nombre del alumno', 'Escuela', 'Tutor']),
  columnasLargas: new Set(['CURP', 'Nombre del alumno', 'Escuela', 'Tutor', 'Localidad']),
  columnasMono: new Set(['CURP']),
  columnaEstado: 'Estado de registro',
  // Alineación: centrados los códigos cortos; a la derecha solo cantidades que se suman.
  columnasCentradas: new Set(['No.', 'Grado', 'Grupo', 'Gdo/Gpo', 'Ruta', 'Expediente', 'Fecha de entrega', 'Peso', 'Talla', 'IMC']),

  // Orden y ancho (mm) de columnas del PDF por formato. `origen`: título de la columna de
  // datos (listadosNominales.js / reportesOficiales.js); `null` = número de renglón.
  // Si la suma excede el ancho útil de la hoja, se escalan en proporción.
  vistas: {
    'LST-BEN-01': [
      { titulo: 'No.', origen: null, mm: 8 },
      { titulo: 'CURP', origen: 'CURP', mm: 38 },
      { titulo: 'Nombre', origen: 'Nombre del alumno', mm: 50 },
      { titulo: 'Grado', origen: 'Grado', mm: 10 },
      { titulo: 'Grupo', origen: 'Grupo', mm: 10 },
      { titulo: 'CCT', origen: 'CCT', mm: 16 },
      { titulo: 'Escuela', origen: 'Escuela', mm: 48 },
      { titulo: 'Turno', origen: 'Turno', mm: 14 },
      { titulo: 'Ruta', origen: 'Ruta', mm: 12 },
      { titulo: 'Tutor', origen: 'Tutor', mm: 40 },
      { titulo: 'Estado', origen: 'Estado de registro', mm: 26 },
    ],
  },

  // Desgloses de los listados nominales, antes de la tabla: renglones máximos por desglose
  // (el resto se agrupa en "Otras (n)"). `default` para los formatos que no declaran los suyos.
  resumen: {
    maxEntradas: 5,
    desgloses: {
      default: [
        { clave: 'Estado de registro', titulo: 'Por estado de registro', insignias: true },
        { clave: 'Ruta', titulo: 'Por ruta', orden: 'nombre' },
        { clave: 'Escuela', titulo: 'Por escuela' },
      ],
      'LST-BUS-02': [
        { clave: 'Estado', titulo: 'Por estado de registro', insignias: true },
        { clave: 'Ruta', titulo: 'Por ruta', orden: 'nombre' },
        { clave: 'Escuela', titulo: 'Por escuela' },
      ],
      'LST-ESC-03': [
        { clave: 'Nivel', titulo: 'Por nivel' },
        { clave: 'Turno', titulo: 'Por turno' },
        { clave: 'Ruta', titulo: 'Por ruta', orden: 'nombre' },
      ],
      'LST-ALU-04': [
        { clave: 'Estado de registro', titulo: 'Por estado de registro', insignias: true },
        { clave: 'Grado', titulo: 'Por grado', orden: 'nombre' },
        { clave: 'Grupo', titulo: 'Por grupo', orden: 'nombre' },
      ],
    },
  },
  // Gráfica de barras (PDF) bajo la tabla: una barra por renglón, escala común, valor y %
  // escritos al final de cada barra. Clave = prefijo del formato.
  // Indicador de avance (REP-ACT): círculo de color + texto (el color nunca va solo; el texto va en negro).
  indicador: {
    columna: 'Avance',
    diametro: 6,
    niveles: { Alto: '#2E7D32', Medio: '#B26A00', Bajo: '#C62828' },
  },
  graficas: {
    // `seccion`: la gráfica usa los renglones de esa sección en lugar de los de la tabla principal.
    'REP-GRD': { titulo: 'Alumnos por nivel', seccion: 'Subtotales por nivel', etiqueta: 'Nivel', valor: 'Alumnos', porcentaje: '% del padrón' },
    // Solo los alumnos medidos: "Sin medición" aplastaría las demás barras.
    'REP-NUT': { titulo: 'Alumnos evaluados por estado nutricional', etiqueta: 'Clasificación', valor: 'Alumnos', porcentaje: '% de evaluados', excluir: ['Sin medición'] },
    'REP-TUR': { titulo: 'Alumnos por turno', etiqueta: 'Turno', valor: 'Alumnos', porcentaje: '% del padrón' },
  },
  marcaAgua: 'DATOS DE PRUEBA',
};
