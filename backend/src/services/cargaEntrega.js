import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pool from '../db/database.js';
import { leerPadronExcel } from '../utils/leerPadronExcel.js';
import { cifrarBeneficiario, hashCurp, hashCurpBase } from '../utils/cifrado.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';
import { CURP_RE, curpDigitoValido, datosDeCurp } from './extraccionRegistro.js';
import { enTransaccion, referenciaBeneficiario, registrarAuditoria } from './auditoria.js';
import { recalcularEstados } from './estadoRegistro.js';

// Carga de entregas sucesivas del padrón DIFEM (8.ª, 9.ª, 10.ª…) en dos pasos:
//
//   1. analizar(): lee el Excel, lo valida y lo compara con la base SIN escribir nada.
//      Clasifica cada alumno y plantel y guarda el plan en memoria (30 min).
//   2. aplicar(): ejecuta ese plan en una transacción, con un evento de auditoría por
//      registro tocado y uno de resumen (CARGA) con el SHA-256 del archivo.
//
// Reglas de protección (el Excel del DIFEM solo manda en lo que el DIFEM administra):
//   - La llave es curp_hash. Si el hash no cambia, la CURP no se vuelve a cifrar y una
//     fila sin cambios reales no se toca (actualizado_en no se mueve).
//   - Plantel, grado y grupo son datos del padrón: se actualizan (el plantel no, si el
//     alumno ya tiene su Expediente Integral del ciclo vigente).
//   - Nombre, apellidos, fecha de nacimiento, género y municipio solo se LLENAN si están
//     vacíos; si difieren de lo guardado (o corregido a mano) van a revisión.
//   - La Localidad solo llena `direccion` si está vacía: nunca pisa un domicilio capturado.
//   - Tutor, peso, talla, documentos, estado y `activo` no se tocan. Los activos que no
//     vienen en el Excel (p. ej. registrados por PDF) solo se listan: nunca hay bajas
//     automáticas. Un alumno en baja que reaparece tampoco se reactiva solo.
//   - Una CURP nueva con la misma base de 16 caracteres que otra ya registrada (o que
//     otra del archivo) no se da de alta: puede ser una CURP corregida y se revisa.

const VIGENCIA_MS = 30 * 60 * 1000;
// Planteles sintéticos de la suite de pruebas (backend/tests/helpers.mjs). Una carga
// que solo los toca se marca `prueba` y no aparece en el historial de la pantalla
// (sigue en la Auditoría Forense, que es inmutable).
const PREFIJO_PRUEBAS = '15XQA';
const ARCHIVO_PRUEBAS_ANTERIOR = 'entrega-qa.xlsx'; // corridas previas a la marca `prueba`
const MAX_DETALLE = 500; // filas por lista en la respuesta (los totales siempre son exactos)
const analisis = new Map();
let aplicando = false;

const CURP_COMPLETA = new RegExp(`^${CURP_RE.source}$`);
const CCT_RE = /^[0-9]{2}[A-Z]{3}[0-9]{4}[A-Z0-9]$/;
const IDENTIDAD = ['nombre', 'apellido_paterno', 'apellido_materno', 'fecha_nacimiento', 'genero', 'municipio'];
const PADRON = ['escuela_cct', 'escuela_nombre', 'grado', 'grupo'];
const CAMPOS_ESCUELA = ['nombre', 'localidad', 'nivel', 'turno', 'sostenimiento', 'marginacion'];
const GRADO_MAXIMO = { Preescolar: 3, Primaria: 6, Secundaria: 3 };
const CATALOGO_ESCUELA = {
  nivel: ['Preescolar', 'Primaria', 'Secundaria'],
  turno: ['Matutino', 'Vespertino', 'Tiempo Completo'],
  sostenimiento: ['Federal', 'Estatal', 'Conafe'],
  marginacion: ['Muy bajo', 'Bajo', 'Medio', 'Alto', 'Muy alto'],
};

const vacio = (v) => v === null || v === undefined || String(v).trim() === '';
const texto = (v) => (vacio(v) ? null : String(v).trim());
// Comparación sin mayúsculas, acentos ni espacios dobles: "José" y "JOSE" no son una diferencia.
const igual = (a, b) => norm(a) === norm(b);
function norm(v) {
  return String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}
const nombreCompleto = (b) => referenciaBeneficiario(b) || '(sin nombre)';
const curpOculta = (c) => (c ? `${c.slice(0, 4)}••••••••••••${c.slice(-2)}` : null);
const recortar = (lista) => ({ total: lista.length, filas: lista.slice(0, MAX_DETALLE) });

// Fotografía del estado de la base: si cambia entre el análisis y la aplicación,
// el plan ya no es confiable y se pide analizar de nuevo.
// Es una suma de verificación de todos los campos de los que depende el plan (no basta
// MAX(actualizado_en): tiene resolución de segundos y no ve dos ediciones en el mismo).
async function huella(conn) {
  const [[b]] = await conn.query(
    `SELECT COUNT(*) AS n, MAX(id) AS id, BIT_XOR(CRC32(CONCAT_WS('|', id, activo, curp_hash, direccion,
            ${[...IDENTIDAD, ...PADRON].join(', ')}))) AS x FROM beneficiarios`
  );
  const [[d]] = await conn.query("SELECT COUNT(*) AS n, MAX(id) AS id FROM documentos WHERE categoria = 'formato_registro' AND activo = 1");
  const [[e]] = await conn.query(
    `SELECT COUNT(*) AS n, BIT_XOR(CRC32(CONCAT_WS('|', cct, ${CAMPOS_ESCUELA.join(', ')}, num_beneficiarios, folio))) AS x FROM escuelas`
  );
  return JSON.stringify([b.n, b.id, String(b.x), d.n, d.id, e.n, String(e.x)]);
}

function validarMenor(m, escuelasArchivo, escuelasBase) {
  if (!CURP_COMPLETA.test(m.curp)) return 'CURP con formato inválido';
  if (!curpDigitoValido(m.curp)) return 'CURP con dígito verificador incorrecto';
  if (!m.nombre || !m.apellido_paterno) return 'faltan nombre o primer apellido';
  const deCurp = datosDeCurp(m.curp);
  if (m.fecha_nacimiento && m.fecha_nacimiento !== deCurp.fecha_nacimiento) return 'la fecha de nacimiento no coincide con la CURP';
  if (m.sexo && m.sexo !== m.curp[10]) return 'el sexo no coincide con la CURP';
  if (!m.escuela_cct || !CCT_RE.test(m.escuela_cct)) return 'C.C.T con formato inválido';
  const escuela = escuelasArchivo.get(m.escuela_cct) || escuelasBase.get(m.escuela_cct);
  if (!escuela) return `el C.C.T ${m.escuela_cct} no está en la hoja Escuelas ni en el catálogo`;
  if (m.grado !== null) {
    const g = Number(m.grado);
    const maximo = GRADO_MAXIMO[escuela.nivel] || 6;
    if (!Number.isInteger(g) || g < 1 || g > maximo) return `grado ${m.grado} fuera de rango para ${escuela.nivel || 'el plantel'}`;
  }
  return null;
}

// Datos del alumno tal como se guardarían (fecha y género salen de la CURP si faltan).
function datosMenor(m) {
  const deCurp = datosDeCurp(m.curp);
  return {
    curp: m.curp,
    nombre: texto(m.nombre)?.toUpperCase() ?? null,
    apellido_paterno: texto(m.apellido_paterno)?.toUpperCase() ?? null,
    apellido_materno: texto(m.apellido_materno)?.toUpperCase() ?? null,
    fecha_nacimiento: m.fecha_nacimiento || deCurp.fecha_nacimiento,
    genero: m.genero || deCurp.genero,
    municipio: texto(m.municipio),
    direccion: texto(m.localidad),
    escuela_cct: m.escuela_cct,
    escuela_nombre: texto(m.escuela_nombre),
    grado: m.grado === null ? null : String(m.grado),
    grupo: texto(m.grupo),
  };
}

export async function analizar({ ruta, archivo, actor, usuario }) {
  const sha256 = createHash('sha256').update(await readFile(ruta)).digest('hex');
  const { menores, escuelas, omitidos, entrega } = await leerPadronExcel(ruta);
  const ciclo = cicloEscolarDe();

  const [baseEscuelas] = await pool.query(`SELECT cct, ${CAMPOS_ESCUELA.join(', ')}, num_beneficiarios, folio FROM escuelas`);
  const escuelasBase = new Map(baseEscuelas.map((e) => [e.cct, e]));
  const [base] = await pool.query(
    `SELECT id, curp_hash, curp_base_hash, activo, estado_registro, direccion, ${IDENTIDAD.join(', ')}, ${PADRON.join(', ')}
       FROM beneficiarios`
  );
  const [conExpediente] = await pool.query(
    "SELECT DISTINCT beneficiario_id AS id FROM documentos WHERE categoria = 'formato_registro' AND ciclo_escolar = ? AND activo = 1",
    [ciclo]
  );
  const expedienteVigente = new Set(conExpediente.map((r) => r.id));
  const porHash = new Map(base.filter((b) => b.curp_hash).map((b) => [b.curp_hash, b]));
  const porBase = new Map();
  for (const b of base) if (b.curp_base_hash) porBase.set(b.curp_base_hash, [...(porBase.get(b.curp_base_hash) || []), b]);

  // ---- Escuelas ----
  const rechazados = [];
  const escuelasArchivo = new Map();
  for (const e of escuelas) {
    if (!CCT_RE.test(e.cct)) { rechazados.push({ hoja: 'Escuelas', fila: e.fila, motivo: 'C.C.T con formato inválido' }); continue; }
    if (escuelasArchivo.has(e.cct)) { rechazados.push({ hoja: 'Escuelas', fila: e.fila, motivo: `C.C.T ${e.cct} repetido en la hoja` }); continue; }
    const fueraDeCatalogo = Object.entries(CATALOGO_ESCUELA).find(([c, valores]) => e[c] && !valores.some((v) => igual(v, e[c])));
    if (fueraDeCatalogo) { rechazados.push({ hoja: 'Escuelas', fila: e.fila, motivo: `${fueraDeCatalogo[0]} "${e[fueraDeCatalogo[0]]}" fuera de catálogo` }); continue; }
    // Valor exacto del catálogo ("ESTATAL" → "Estatal"), igual que el módulo de escuelas.
    for (const [c, valores] of Object.entries(CATALOGO_ESCUELA)) if (e[c]) e[c] = valores.find((v) => igual(v, e[c]));
    escuelasArchivo.set(e.cct, e);
  }
  for (const fila of omitidos.escuelas) rechazados.push({ hoja: 'Escuelas', fila, motivo: 'fila sin C.C.T o sin nombre de escuela' });

  const escuelasNuevas = [];
  const escuelasActualizar = [];
  const revisionEscuelas = [];
  for (const e of escuelasArchivo.values()) {
    const actual = escuelasBase.get(e.cct);
    if (!actual) { escuelasNuevas.push(e); continue; }
    const cambios = {};
    for (const c of ['num_beneficiarios', 'folio']) {
      if (e[c] !== null && Number(e[c]) !== Number(actual[c])) cambios[c] = { antes: actual[c], despues: e[c] };
    }
    for (const c of CAMPOS_ESCUELA) {
      if (vacio(e[c])) continue;
      if (vacio(actual[c])) cambios[c] = { antes: null, despues: e[c] };
      else if (!igual(actual[c], e[c])) revisionEscuelas.push({ cct: e.cct, campo: c, actual: actual[c], excel: e[c] });
    }
    if (Object.keys(cambios).length) escuelasActualizar.push({ cct: e.cct, nombre: actual.nombre, cambios });
  }

  // ---- Alumnos ----
  for (const fila of omitidos.menores) rechazados.push({ hoja: 'Menores', fila, motivo: 'CURP de largo distinto a 18 o sin nombre' });
  const vistos = new Map(); // curp -> fila (repetidas dentro del archivo)
  const basesArchivo = new Map(); // base de 16 -> filas, para CURP nuevas que chocan entre sí
  const validos = [];
  for (const m of menores) {
    if (vistos.has(m.curp)) { rechazados.push({ hoja: 'Menores', fila: m.fila, motivo: `CURP repetida en el archivo (fila ${vistos.get(m.curp)})` }); continue; }
    vistos.set(m.curp, m.fila);
    const motivo = validarMenor(m, escuelasArchivo, escuelasBase);
    if (motivo) { rechazados.push({ hoja: 'Menores', fila: m.fila, motivo }); continue; }
    const baseCurp = m.curp.slice(0, 16);
    basesArchivo.set(baseCurp, [...(basesArchivo.get(baseCurp) || []), m.fila]);
    validos.push(m);
  }

  const nuevos = [];
  const actualizar = [];
  const revision = [];
  const curpCorregida = [];
  const bajas = [];
  let sinCambios = 0;
  let camposLlenados = 0;
  const hashesArchivo = new Set();

  for (const m of validos) {
    const hash = hashCurp(m.curp);
    hashesArchivo.add(hash);
    const datos = datosMenor(m);
    const b = porHash.get(hash);
    if (!b) {
      const mismaBase = (porBase.get(hashCurpBase(m.curp)) || []).filter((x) => x.curp_hash !== hash);
      const otrasFilas = basesArchivo.get(m.curp.slice(0, 16)).filter((f) => f !== m.fila);
      if (mismaBase.length || otrasFilas.length) {
        curpCorregida.push({
          fila: m.fila, nombre: nombreCompleto(datos), curp: curpOculta(m.curp), escuela_cct: m.escuela_cct,
          coincideCon: mismaBase.map((x) => ({ id: x.id, nombre: nombreCompleto(x), activo: Boolean(x.activo) })),
          filasDelArchivo: otrasFilas,
        });
      } else nuevos.push({ fila: m.fila, datos });
      continue;
    }
    if (!b.activo) { bajas.push({ id: b.id, fila: m.fila, nombre: nombreCompleto(b), escuela_cct: b.escuela_cct }); continue; }

    const cambios = {};
    const protegido = expedienteVigente.has(b.id);
    for (const c of PADRON) {
      if (vacio(datos[c]) || String(datos[c]) === String(b[c] ?? '')) continue;
      if (protegido && (c === 'escuela_cct' || c === 'escuela_nombre')) {
        if (!igual(datos[c], b[c])) revision.push({ id: b.id, nombre: nombreCompleto(b), campo: c, actual: b[c], excel: datos[c], motivo: 'plantel fijado por el Expediente Integral del ciclo vigente' });
        continue;
      }
      cambios[c] = { antes: b[c], despues: datos[c] };
    }
    for (const c of IDENTIDAD) {
      if (vacio(datos[c])) continue;
      if (vacio(b[c])) { cambios[c] = { antes: null, despues: datos[c] }; camposLlenados += 1; }
      else if (!igual(b[c], datos[c])) revision.push({ id: b.id, nombre: nombreCompleto(b), campo: c, actual: b[c], excel: datos[c], motivo: 'difiere de lo guardado; no se sobrescribe' });
    }
    if (vacio(b.direccion) && !vacio(datos.direccion)) { cambios.direccion = { antes: null, despues: datos.direccion }; camposLlenados += 1; }

    if (Object.keys(cambios).length) actualizar.push({ id: b.id, nombre: nombreCompleto(b), cambios });
    else sinCambios += 1;
  }

  const ausentes = base
    .filter((b) => b.activo && (!b.curp_hash || !hashesArchivo.has(b.curp_hash)))
    .map((b) => ({ id: b.id, nombre: nombreCompleto(b), escuela_cct: b.escuela_cct, estado_registro: b.estado_registro, sinCurp: !b.curp_hash }));

  // ¿Este mismo archivo ya se aplicó antes?
  const [[previa]] = await pool.query(
    `SELECT a.fecha, u.nombre AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
      WHERE a.accion = 'CARGA' AND JSON_UNQUOTE(JSON_EXTRACT(a.detalles, '$.sha256')) = ? ORDER BY a.id DESC LIMIT 1`,
    [sha256]
  );

  const plan = {
    id: randomUUID(),
    archivo,
    sha256,
    entrega,
    ciclo,
    usuario,
    actor,
    creado: Date.now(),
    expira: Date.now() + VIGENCIA_MS,
    huella: await huella(pool),
    prueba: escuelasArchivo.size > 0 && [...escuelasArchivo.keys(), ...validos.map((m) => m.escuela_cct)].every((c) => c.startsWith(PREFIJO_PRUEBAS)),
    yaAplicado: previa ? { fecha: previa.fecha, usuario: previa.usuario } : null,
    nuevos,
    actualizar,
    escuelasNuevas,
    escuelasActualizar,
    resumen: {
      filasLeidas: menores.length + omitidos.menores.length,
      nuevos: nuevos.length,
      sinCambios,
      actualizar: actualizar.length,
      cambiosPadron: actualizar.filter((a) => PADRON.some((c) => c in a.cambios)).length,
      camposLlenados,
      revision: revision.length,
      alumnosEnRevision: new Set(revision.map((r) => r.id)).size,
      curpCorregida: curpCorregida.length,
      ausentes: ausentes.length,
      bajas: bajas.length,
      rechazados: rechazados.length,
      escuelasLeidas: escuelas.length,
      escuelasNuevas: escuelasNuevas.length,
      escuelasActualizar: escuelasActualizar.length,
      revisionEscuelas: revisionEscuelas.length,
    },
    detalle: {
      nuevos: recortar(nuevos.map(({ fila, datos }) => ({ fila, nombre: nombreCompleto(datos), curp: curpOculta(datos.curp), escuela_cct: datos.escuela_cct, grado: datos.grado, grupo: datos.grupo }))),
      actualizar: recortar(actualizar),
      revision: recortar(revision),
      curpCorregida: recortar(curpCorregida),
      ausentes: recortar(ausentes),
      bajas: recortar(bajas),
      rechazados: recortar(rechazados),
      escuelasNuevas: recortar(escuelasNuevas.map((e) => ({ cct: e.cct, nombre: e.nombre, localidad: e.localidad, nivel: e.nivel, turno: e.turno }))),
      escuelasActualizar: recortar(escuelasActualizar),
      revisionEscuelas: recortar(revisionEscuelas),
    },
  };
  purgar();
  analisis.set(plan.id, plan);
  return vistaPublica(plan);
}

export function vistaPublica(plan) {
  const { actor, nuevos, actualizar, escuelasNuevas, escuelasActualizar, huella: _h, ...publico } = plan;
  return publico;
}

export function obtener(id) {
  purgar();
  return analisis.get(id) || null;
}

export function descartar(id) {
  return analisis.delete(id);
}

function purgar() {
  const ahora = Date.now();
  for (const [id, p] of analisis) if (p.expira < ahora) analisis.delete(id);
}

export async function aplicar(id, actor) {
  const plan = obtener(id);
  if (!plan) throw Object.assign(new Error('El análisis no existe o expiró (30 min). Vuelva a analizar el archivo.'), { status: 404 });
  if (aplicando) throw Object.assign(new Error('Ya se está aplicando una entrega. Espere a que termine.'), { status: 409 });
  aplicando = true;
  const origen = 'carga_entrega';
  const etiqueta = plan.entrega?.folio ? `${plan.entrega.folio}${plan.entrega.mes ? ` · ${plan.entrega.mes}` : ''}` : plan.archivo;
  try {
    const resultado = await enTransaccion(pool, async (conn) => {
      if ((await huella(conn)) !== plan.huella) {
        throw Object.assign(new Error('La base cambió desde el análisis (altas, ediciones o bajas). Vuelva a analizar el archivo antes de aplicar.'), { status: 409 });
      }
      const comun = { origen, entrega: etiqueta, archivo: plan.archivo };

      for (const e of plan.escuelasNuevas) {
        const fila = { cct: e.cct, ...Object.fromEntries(CAMPOS_ESCUELA.map((c) => [c, texto(e[c])])), num_beneficiarios: e.num_beneficiarios, folio: e.folio };
        await conn.query(`INSERT INTO escuelas (${Object.keys(fila).join(', ')}) VALUES (?)`, [Object.values(fila)]);
        await registrarAuditoria(conn, actor, { accion: 'ALTA', tabla: 'escuelas', registroId: e.cct, detalles: { referencia: `${e.cct} · ${e.nombre}`, ...comun } });
      }
      for (const e of plan.escuelasActualizar) {
        const columnas = Object.keys(e.cambios);
        await conn.query(`UPDATE escuelas SET ${columnas.map((c) => `${c} = ?`).join(', ')} WHERE cct = ?`, [...columnas.map((c) => e.cambios[c].despues), e.cct]);
        await registrarAuditoria(conn, actor, { accion: 'EDICION', tabla: 'escuelas', registroId: e.cct, detalles: { referencia: `${e.cct} · ${e.nombre}`, ...comun, cambios: e.cambios } });
      }

      const tocados = [];
      for (const { datos } of plan.nuevos) {
        const fila = cifrarBeneficiario(datos);
        const columnas = Object.keys(fila);
        const [r] = await conn.query(`INSERT INTO beneficiarios (${columnas.join(', ')}) VALUES (?)`, [columnas.map((c) => fila[c])]);
        tocados.push(r.insertId);
        await registrarAuditoria(conn, actor, {
          accion: 'ALTA', tabla: 'beneficiarios', registroId: r.insertId,
          detalles: { referencia: referenciaBeneficiario(datos), ...comun, escuela_cct: datos.escuela_cct, grado: datos.grado },
        });
      }
      for (const a of plan.actualizar) {
        // Solo las columnas que cambian: la CURP no se reescribe ni se vuelve a cifrar.
        const columnas = Object.keys(a.cambios);
        await conn.query(
          `UPDATE beneficiarios SET ${columnas.map((c) => `${c} = ?`).join(', ')}, actualizado_en = NOW() WHERE id = ?`,
          [...columnas.map((c) => a.cambios[c].despues), a.id]
        );
        tocados.push(a.id);
        await registrarAuditoria(conn, actor, { accion: 'EDICION', tabla: 'beneficiarios', registroId: a.id, detalles: { referencia: a.nombre, ...comun, cambios: a.cambios } });
      }
      const estadosCambiados = tocados.length ? await recalcularEstados(conn, { ids: tocados, ciclo: plan.ciclo }) : 0;

      const r = plan.resumen;
      await registrarAuditoria(conn, actor, {
        accion: 'CARGA',
        tabla: 'beneficiarios',
        detalles: {
          referencia: `Carga de entrega ${etiqueta}: ${r.nuevos} nuevos, ${r.actualizar} actualizados, ${r.revision} diferencias a revisar`,
          ...comun,
          sha256: plan.sha256,
          ...(plan.prueba ? { prueba: true } : {}),
          nuevos: r.nuevos, actualizados: r.actualizar, sinCambios: r.sinCambios, camposLlenados: r.camposLlenados,
          revision: r.revision, curpCorregida: r.curpCorregida, ausentes: r.ausentes, bajasQueReaparecen: r.bajas,
          rechazados: r.rechazados, escuelasNuevas: r.escuelasNuevas, escuelasActualizadas: r.escuelasActualizar,
          estadosRecalculados: estadosCambiados,
        },
      });
      return { nuevos: r.nuevos, actualizados: r.actualizar, sinCambios: r.sinCambios, escuelasNuevas: r.escuelasNuevas, escuelasActualizadas: r.escuelasActualizar, estadosRecalculados: estadosCambiados };
    });
    analisis.delete(id);
    return { entrega: etiqueta, archivo: plan.archivo, sha256: plan.sha256, ...resultado };
  } finally {
    aplicando = false;
  }
}

/** Historial de cargas de entregas (eventos CARGA de la bitácora), sin las de la suite de pruebas. */
export async function historial({ incluirPruebas = false } = {}) {
  const [filas] = await pool.query(
    `SELECT a.id, a.fecha, u.nombre AS usuario, a.detalles FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
      WHERE a.accion = 'CARGA' ORDER BY a.id DESC LIMIT 50`
  );
  return filas.flatMap((f) => {
    const d = typeof f.detalles === 'string' ? JSON.parse(f.detalles) : f.detalles || {};
    if (!incluirPruebas && (d.prueba || d.archivo === ARCHIVO_PRUEBAS_ANTERIOR)) return [];
    return {
      id: f.id, fecha: f.fecha, usuario: f.usuario, entrega: d.entrega || null, archivo: d.archivo || null, sha256: d.sha256 || null,
      nuevos: d.nuevos ?? null, actualizados: d.actualizados ?? null, revision: d.revision ?? null, ausentes: d.ausentes ?? null,
      origen: d.origen || 'carga_padron', referencia: d.referencia || null,
    };
  });
}
