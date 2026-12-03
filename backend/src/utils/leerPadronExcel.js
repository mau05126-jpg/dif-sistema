import ExcelJS from 'exceljs';

// Lector del libro "Formatos de Entrega" (.xlsx / .xlsm) del Programa de
// Desayunos Escolares. Solo dos hojas son tablas de datos:
//   - "Menores":  encabezado en la fila 1, una fila por alumno. Las columnas sin
//     encabezado (N–S: fórmulas auxiliares de impresión) y las filas que solo
//     tienen esas fórmulas se ignoran.
//   - "Escuelas": encabezado en la fila ~10 (hay títulos arriba), una fila por plantel.
//     Al final trae el aviso de privacidad en celdas combinadas: se descarta.
// De la hoja oculta "Entregas" solo se toma el folio de la entrega (p. ej.
// "8a. Entrega") y el mes. Recibo, Concentrado Mensual y Registro Diario son
// formatos de impresión derivados y se ignoran.
//
// Se usa el lector en streaming de ExcelJS: recorre las filas sin cargar el
// libro completo en memoria. Las macros de un .xlsm nunca se ejecutan; el
// archivo se trata únicamente como datos.

const HOJA_MENORES = 'menores';
const HOJA_ESCUELAS = 'escuelas';
const HOJA_ENTREGAS = 'entregas';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// "C.C.T" -> "cct", "Tip. Escuela" -> "tipescuela", "Marginación 2020" -> "marginacion2020"
function normalizarEncabezado(valor) {
  return texto(valor)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

// Valor de celda como texto plano (fórmulas -> resultado, texto enriquecido -> texto).
function texto(valor) {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  if (typeof valor === 'object') {
    if ('result' in valor) return texto(valor.result);
    if (Array.isArray(valor.richText)) return valor.richText.map((r) => r.text).join('');
    if ('text' in valor) return texto(valor.text);
    return '';
  }
  return String(valor).replace(/\s+/g, ' ').trim();
}

function capitalizar(valor) {
  const t = texto(valor).toLowerCase();
  return t ? t[0].toUpperCase() + t.slice(1) : null;
}

// Acepta "25/09/2020", "2020-09-25" o una fecha de Excel; devuelve "YYYY-MM-DD" o null.
function fechaISO(valor) {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) return valor.toISOString().slice(0, 10);
  const t = texto(valor);
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const [, d, mes, a] = m;
    const iso = `${a}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return Number.isNaN(Date.parse(iso)) ? null : iso;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m && !Number.isNaN(Date.parse(m[0])) ? m[0] : null;
}

function entero(valor) {
  const n = Number.parseInt(texto(valor), 10);
  return Number.isNaN(n) ? null : n;
}

const SEXO = { H: 'Masculino', M: 'Femenino' }; // mismos valores que el formulario de Beneficiarios

function mapearMenor(fila, numeroFila) {
  const curp = (fila.curp || '').toUpperCase();
  return {
    fila: numeroFila,
    inegi: fila.inegi || null,
    localidad: fila.localidad || null,
    sexo: (fila.sexo || '').toUpperCase() || null,
    curp,
    nombre: fila.nombres || null,
    apellido_paterno: fila.primerap || null,
    apellido_materno: fila.segundoap || null,
    fecha_nacimiento: fechaISO(fila.fechanacimiento),
    genero: SEXO[(fila.sexo || '').toUpperCase()] || null,
    municipio: fila.municipio || null,
    direccion: fila.localidad || null, // el padrón solo trae la localidad
    escuela_cct: (fila.cct || '').toUpperCase() || null,
    escuela_nombre: fila.nombredelaescuela || null,
    grado: fila.grado || null,
    grupo: (fila.grupo || '').toUpperCase() || null,
  };
}

function mapearEscuela(fila, numeroFila) {
  return {
    fila: numeroFila,
    cct: (fila.cct || '').toUpperCase(),
    nombre: fila.nombredeescuela || null,
    localidad: fila.localidad || null,
    nivel: capitalizar(fila.tipescuela),
    turno: capitalizar(fila.turno),
    sostenimiento: capitalizar(fila.estancia),
    marginacion: capitalizar(fila.marginacion2020),
    num_beneficiarios: entero(fila.nobeneficiarios),
    folio: entero(fila.folio),
  };
}

/**
 * Lee las hojas Menores y Escuelas. Devuelve filas ya mapeadas a las columnas
 * de MySQL y los números de fila omitidos (sin datos personales).
 */
export async function leerPadronExcel(rutaArchivo) {
  try {
    return await procesarHojas(
      new ExcelJS.stream.xlsx.WorkbookReader(rutaArchivo, {
        sharedStrings: 'cache',
        hyperlinks: 'ignore',
        styles: 'ignore',
        worksheets: 'emit',
      })
    );
  } catch (err) {
    if (err.status) throw err;
    // El lector en streaming exige que workbook.xml venga antes que las hojas dentro
    // del .xlsx; algunos programas lo guardan al revés. Se reintenta cargando el libro
    // completo (el padrón cabe sin problema en memoria).
    const libro = new ExcelJS.Workbook();
    try {
      await libro.xlsx.readFile(rutaArchivo);
    } catch {
      throw Object.assign(new Error('El archivo no es un libro de Excel válido (.xlsx o .xlsm)'), { status: 422 });
    }
    return procesarHojas(hojasEnMemoria(libro));
  }
}

// Misma forma que las hojas del lector en streaming: { name } + iterable de filas.
function* hojasEnMemoria(libro) {
  for (const ws of libro.worksheets) {
    const filas = [];
    ws.eachRow((row) => filas.push(row));
    yield { name: ws.name, [Symbol.asyncIterator]: async function* () { yield* filas; } };
  }
}

async function procesarHojas(reader) {
  const menores = [];
  const escuelas = [];
  const omitidos = { menores: [], escuelas: [] };
  const hojasEncontradas = new Set();
  let entrega = null;

  for await (const hoja of reader) {
    const nombreHoja = normalizarEncabezado(hoja.name);
    const esMenores = nombreHoja === HOJA_MENORES;
    const esEscuelas = nombreHoja === HOJA_ESCUELAS;

    if (nombreHoja === HOJA_ENTREGAS) {
      entrega = await leerEntrega(hoja);
      continue;
    }
    if (!esMenores && !esEscuelas) {
      for await (const _ of hoja); // hay que consumir la hoja para avanzar a la siguiente
      continue;
    }
    hojasEncontradas.add(nombreHoja);

    let columnas = null; // índice de columna -> encabezado normalizado
    for await (const row of hoja) {
      const valores = row.values; // base 1

      if (!columnas) {
        const encabezados = valores.map(normalizarEncabezado);
        // La fila de encabezado es la primera que contiene la columna C.C.T
        // (en "Escuelas" hay filas de título antes).
        if (encabezados.includes('cct') && (encabezados.includes('curp') || encabezados.includes('nombredeescuela'))) {
          columnas = encabezados;
        }
        continue;
      }

      const fila = {};
      columnas.forEach((clave, i) => {
        if (clave && !(clave in fila)) fila[clave] = texto(valores[i]);
      });

      if (esMenores) {
        const menor = mapearMenor(fila, row.number);
        if (!menor.curp && !menor.nombre) continue; // fila vacía
        if (menor.curp.length !== 18 || !menor.nombre || !menor.apellido_paterno) {
          omitidos.menores.push(row.number);
          continue;
        }
        menores.push(menor);
      } else {
        const escuela = mapearEscuela(fila, row.number);
        if (!escuela.cct) continue; // filas vacías o de totales al final
        // Aviso de privacidad (celdas combinadas al final): un texto largo, no un plantel.
        if (escuela.cct.length > 20 && !/\d{2}[A-Z]{3}\d{4}/.test(escuela.cct)) continue;
        if (escuela.cct.length > 20 || !escuela.nombre) {
          omitidos.escuelas.push(row.number);
          continue;
        }
        escuelas.push(escuela);
      }
    }

    if (!columnas) {
      throw Object.assign(new Error(`No se encontró la fila de encabezados en la hoja "${hoja.name}"`), {
        status: 422,
      });
    }
  }

  for (const requerida of [HOJA_MENORES, HOJA_ESCUELAS]) {
    if (!hojasEncontradas.has(requerida)) {
      throw Object.assign(new Error(`El libro no contiene la hoja "${requerida === HOJA_MENORES ? 'Menores' : 'Escuelas'}"`), {
        status: 422,
      });
    }
  }

  return { menores, escuelas, omitidos, entrega };
}

// Hoja "Entregas" (oculta): folio ("Folio: 8a. Entrega"), número de entrega y mes.
async function leerEntrega(hoja) {
  const textos = [];
  for await (const row of hoja) for (const v of row.values) if (texto(v)) textos.push(texto(v));
  const folio = textos.map((t) => /folio:\s*(.+)/i.exec(t)?.[1]?.trim()).find(Boolean) || null;
  const mes = textos.map((t) => t.toLowerCase()).find((t) => MESES.includes(t)) || null;
  const numero = folio ? Number.parseInt(folio, 10) || null : null;
  return folio || mes ? { folio, numero, mes: mes ? mes[0].toUpperCase() + mes.slice(1) : null } : null;
}
