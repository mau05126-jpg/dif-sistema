import pool from '../db/database.js';
import { descifrarBeneficiario } from '../utils/cifrado.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';
import { emitir, enviarEmitido, formatoOError } from '../services/emisionReportes.js';
import {
  LISTADOS,
  describirFiltros,
  etiquetaEstado,
  filtrosBeneficiarios,
  nombreCompleto,
  totalesListado,
} from '../services/listadosNominales.js';
import { contar } from '../services/pdf/formato.js';
import { COLUMNAS_RESULTADO, MAX_EXPORTAR, ORDEN_RESULTADO, SIN_RUTA, prepararBusqueda } from './busquedaController.js';
import { consultarAlumnos, consultarEscuelas } from './escuelasController.js';

// Exportación real a PDF y Excel (.xlsx) de los listados nominales (Nov S2-S3).
// Todas son POST { formato: 'pdf' | 'xlsx', ...filtros } y responden el archivo
// emitido (folio y SHA-256 en cabeceras); la emisión queda en reportes_emitidos y en
// la auditoría. Solo leen el padrón, así que las pueden usar los tres roles.

const aviso = (n) =>
  n >= MAX_EXPORTAR ? [`Se exportaron los primeros ${MAX_EXPORTAR.toLocaleString('es-MX')} registros; acote los filtros para el resto.`] : [];
const fecha = (v) => (v ? String(v).slice(0, 10) : '');
const sinRuta = (r) => (r === SIN_RUTA ? 'Sin ruta' : r);

// POST /api/beneficiarios/exportar { formato, q?, cct?, grado?, estado?, registro? }
export async function beneficiarios(req, res) {
  const p = req.body || {};
  const formato = formatoOError(p.formato);
  const { where, params, orden, paramsOrden } = filtrosBeneficiarios(p);
  const reporte = LISTADOS.beneficiarios;
  const subtitulo = describirFiltros([
    ['Búsqueda', p.q], ['Plantel', p.cct], ['Grado', p.grado && `${p.grado}°`],
    ['Estatus', { activo: 'Activos', inactivo: 'Inactivos / baja' }[p.estado || 'activo']], ['Estado de registro', p.registro && etiquetaEstado(p.registro)],
  ]);
  const emitido = await emitir(req, {
    reporte, formato, ciclo: cicloEscolarDe(), subtitulo, origen: 'exportacion_beneficiarios',
    obtenerDatos: async () => {
      const [rows] = await pool.query(
        `SELECT b.*, e.turno, e.ruta FROM beneficiarios b LEFT JOIN escuelas e ON e.cct = b.escuela_cct
           ${where} ORDER BY ${orden} LIMIT ?`,
        [...params, ...paramsOrden, MAX_EXPORTAR]
      );
      const filas = rows.map(descifrarBeneficiario).map((b) => [
        b.curp || '', nombreCompleto(b), b.escuela_cct || '', b.escuela_nombre || '', b.turno || '', b.ruta || '',
        b.grado ? `${b.grado}°` : '', b.grupo || '', b.tutor_nombre || '', etiquetaEstado(b.estado_registro),
      ]);
      return { filas, totales: totalesListado(reporte.columnas, filas.length), notas: [
        'CURP y datos del tutor se guardan cifrados (AES-256-GCM) y se descifran solo para este documento.',
        ...aviso(filas.length),
      ] };
    },
  });
  enviarEmitido(res, emitido);
}

// POST /api/beneficiarios/busqueda/exportar { formato, ...mismos filtros de GET /busqueda }
export async function busqueda(req, res) {
  const p = req.body || {};
  const formato = formatoOError(p.formato);
  const consulta = prepararBusqueda(p);
  if (consulta.error) return res.status(400).json({ error: consulta.error });
  const { ciclo, desde, paramsDesde } = consulta;
  const reporte = LISTADOS.busqueda;
  const subtitulo = describirFiltros([
    ['Búsqueda', p.q], ['Plantel', p.cct], ['Nivel', p.nivel], ['Turno', p.turno], ['Localidad', p.localidad], ['Ruta', sinRuta(p.ruta)],
    ['Grados', p.grados], ['Estatus', p.estatus], ['Expediente', p.expediente && p.expediente !== 'todos' ? p.expediente : ''],
    ['Estado de registro', String(p.registro || '').split(',').filter(Boolean).map(etiquetaEstado).join(', ')],
    ['Peso', (p.pesoMin || p.pesoMax) && `${p.pesoMin || '…'}–${p.pesoMax || '…'} kg`],
    ['Talla', (p.tallaMin || p.tallaMax) && `${p.tallaMin || '…'}–${p.tallaMax || '…'} cm`],
  ]);
  const emitido = await emitir(req, {
    reporte, formato, ciclo, subtitulo, origen: 'exportacion_busqueda',
    obtenerDatos: async () => {
      const [rows] = await pool.query(`SELECT ${COLUMNAS_RESULTADO} ${desde} ORDER BY ${ORDEN_RESULTADO} LIMIT ?`, [...paramsDesde, MAX_EXPORTAR]);
      const filas = rows.map(descifrarBeneficiario).map((b) => [
        b.curp || '', nombreCompleto(b), b.escuela_cct || '', b.escuela_nombre || '', b.nivel || '', b.turno || '', b.localidad || '',
        b.ruta || '', [b.grado && `${b.grado}°`, b.grupo].filter(Boolean).join(' '), b.peso ?? '', b.talla ?? '', b.imc ?? '',
        etiquetaEstado(b.estado_registro), b.expediente_id ? `Sí ${fecha(b.expediente_fecha)}` : 'No',
      ]);
      return { filas, totales: totalesListado(reporte.columnas, filas.length), notas: [
        `Expediente: Expediente Integral activo en el ciclo ${ciclo}. Peso en kg, talla en cm, IMC = kg/m².`,
        ...aviso(filas.length),
      ] };
    },
  });
  enviarEmitido(res, emitido);
}

// POST /api/escuelas/exportar { formato, q?, nivel?, turno?, sostenimiento?, ruta? }
export async function escuelas(req, res) {
  const p = req.body || {};
  const formato = formatoOError(p.formato);
  const reporte = LISTADOS.escuelas;
  const emitido = await emitir(req, {
    reporte, formato, ciclo: cicloEscolarDe(), origen: 'exportacion_escuelas',
    subtitulo: describirFiltros([
      ['Búsqueda', p.q], ['Nivel', p.nivel], ['Turno', p.turno], ['Sostenimiento', p.sostenimiento], ['Ruta', sinRuta(p.ruta)],
    ]).replace('padrón completo', 'catálogo completo'),
    obtenerDatos: async () => {
      const rows = await consultarEscuelas(p);
      const filas = rows.map((e) => [
        e.cct, e.nombre, e.localidad || '', e.ruta || '', e.nivel || '', e.turno || '', e.sostenimiento || '', e.marginacion || '',
        Number(e.beneficiarios_activos || 0), Number(e.documentos || 0),
      ]);
      const suma = (i) => filas.reduce((s, f) => s + f[i], 0);
      return {
        filas,
        totales: ['TOTAL', contar(filas.length, 'planteles'), '', '', '', '', '', '', suma(8), suma(9)],
        notas: ['Alumnos activos: beneficiarios activos ligados al CCT. Evidencias: documentos propios del plantel (sin expedientes de alumnos).'],
      };
    },
  });
  enviarEmitido(res, emitido);
}

// POST /api/escuelas/:cct/alumnos/exportar { formato, ciclo? }
export async function alumnosPlantel(req, res) {
  const p = req.body || {};
  const formato = formatoOError(p.formato);
  const datos = await consultarAlumnos(req.params.cct, p.ciclo);
  if (datos.status) return res.status(datos.status).json({ error: datos.error });
  const { plantel, ciclo } = datos;
  const reporte = LISTADOS.alumnosPlantel;
  const subtitulo = `Plantel ${plantel.cct} · ${plantel.nombre}${[plantel.localidad, plantel.nivel, plantel.turno, plantel.ruta && `Ruta ${plantel.ruta}`]
    .filter(Boolean).map((v) => ` · ${v}`).join('')}`;
  const emitido = await emitir(req, {
    reporte, formato, ciclo, subtitulo, origen: 'exportacion_alumnos_plantel',
    obtenerDatos: async () => {
      const filas = datos.alumnos.map((a, i) => [
        i + 1, a.curp || '', nombreCompleto(a), a.grado ? `${a.grado}°` : '', a.grupo || '', etiquetaEstado(a.estado_registro),
        a.expediente ? 'Entregado' : 'Pendiente', fecha(a.expediente?.creado_en),
      ]);
      const totales = totalesListado(reporte.columnas, filas.length);
      totales[6] = `${datos.conExpediente} entregados`;
      totales[7] = `${datos.pendientes} pendientes`;
      return { filas, totales, notas: [`Expediente: Expediente Integral activo del alumno en el ciclo ${ciclo}.`] };
    },
  });
  enviarEmitido(res, emitido);
}
