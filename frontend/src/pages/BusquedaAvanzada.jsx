import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import { ESTADOS_REGISTRO, EstadoRegistroBadge, etiquetaEstado } from '../components/EstadoRegistro.jsx';

// Etapas del trámite que se pueden filtrar (la baja se filtra con "Estatus en el Padrón").
const ETAPAS_REGISTRO = ['preregistro', 'registro_completo', 'documentacion_entregada'];

// Búsqueda Avanzada sobre el padrón REAL: GET /api/beneficiarios/busqueda (filtros,
// paginación y resumen calculados en el servidor sobre beneficiarios + escuelas +
// documentos) y GET /api/beneficiarios/busqueda/opciones (valores reales de los
// filtros: niveles, turnos, localidades, grados y rango de peso/talla registrados).

const PAGE_SIZE = 10;
const DEBOUNCE_MS = 350;

const ESTATUS = [
  { value: 'activo', label: 'Activo' },
  { value: 'inactivo', label: 'Inactivo' },
  { value: 'todos', label: 'Todos' },
];
const EXPEDIENTE = [
  { value: 'todos', label: 'Todos' },
  { value: 'con', label: 'Con expediente' },
  { value: 'sin', label: 'Pendiente' },
];

const FILTROS_INICIALES = {
  q: '',
  cct: '',
  localidad: '',
  nivel: '',
  turno: '',
  grados: [],
  estatus: 'activo',
  registro: [],
  ciclo: '',
  expediente: 'todos',
  somatometria: false,
  pesoMin: null,
  pesoMax: null,
  tallaMin: null,
  tallaMax: null,
};

// Semáforo IMC de la pantalla (mismos cortes que el servidor). Solo para alumnos con
// peso y talla registrados; el resto se muestra como "Sin medición".
function classifyImc(imc) {
  if (imc === null || imc === undefined) {
    return { key: 'sin', label: 'Sin medición', badgeClass: 'bg-surface-container text-on-surface-variant', dotClass: 'bg-outline-variant' };
  }
  if (imc < 15) {
    return { key: 'bajo', label: 'Bajo Peso', badgeClass: 'bg-warm-sand/40 text-[#8C581E]', dotClass: 'bg-warm-sand' };
  }
  if (imc >= 20) {
    return { key: 'sobrepeso', label: 'Sobrepeso', badgeClass: 'bg-[#BF216B]/15 text-[#BF216B]', dotClass: 'bg-[#BF216B]' };
  }
  return { key: 'normal', label: 'Normal', badgeClass: 'bg-status-success/15 text-status-success', dotClass: 'bg-status-success' };
}

function fullName(b) {
  return [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
}

function apellidosNombre(b) {
  return `${[b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ')}, ${b.nombre || ''}`.toUpperCase();
}

const pct = (n, total) => (total ? (n / total) * 100 : 0);

function downloadCsv(filename, rows) {
  const csv = rows.map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Parámetros de la API a partir de los filtros de la pantalla.
function aParametros(f, extra = {}) {
  const p = { estatus: f.estatus, expediente: f.expediente, ...extra };
  for (const k of ['q', 'cct', 'localidad', 'nivel', 'turno', 'ciclo']) if (String(f[k] || '').trim()) p[k] = String(f[k]).trim();
  if (f.grados.length) p.grados = f.grados.join(',');
  if (f.registro.length) p.registro = f.registro.join(',');
  if (f.somatometria) {
    for (const k of ['pesoMin', 'pesoMax', 'tallaMin', 'tallaMax']) if (f[k] !== null) p[k] = f[k];
  }
  return p;
}

export default function BusquedaAvanzada() {
  const [opciones, setOpciones] = useState(null);
  const [escuelas, setEscuelas] = useState([]);
  const [ciclos, setCiclos] = useState([]);
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);
  const [aplicados, setAplicados] = useState(FILTROS_INICIALES);
  const [page, setPage] = useState(1);
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [exportando, setExportando] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(() => new Date());
  const [viewingRow, setViewingRow] = useState(null);
  const peticion = useRef(0);

  // Valores reales para los filtros.
  useEffect(() => {
    client
      .get('/beneficiarios/busqueda/opciones')
      .then((r) => setOpciones(r.data))
      .catch(() => setError('No se pudieron cargar las opciones de los filtros.'));
    client
      .get('/escuelas')
      .then((r) => setEscuelas(r.data))
      .catch(() => {});
    client
      .get('/documentos/catalogo')
      .then((r) => setCiclos([r.data.cicloActual, ...(r.data.ciclosHistoricos || [])].filter(Boolean)))
      .catch(() => {});
  }, []);

  // Rango de los deslizadores = peso/talla realmente registrados en el padrón.
  const medidas = opciones?.medidas;
  const limites = useMemo(
    () => ({
      peso: { min: Math.floor(Math.min(medidas?.pesoMin ?? 8, 8)), max: Math.ceil(Math.max(medidas?.pesoMax ?? 80, 80)) },
      talla: { min: Math.floor(Math.min(medidas?.tallaMin ?? 50, 50)), max: Math.ceil(Math.max(medidas?.tallaMax ?? 180, 180)) },
    }),
    [medidas]
  );

  // Los filtros se aplican solos (con una pausa breve al escribir) o con "Aplicar Filtros".
  useEffect(() => {
    if (filtros === aplicados) return undefined; // nada nuevo que aplicar (p. ej. al montar)
    const t = setTimeout(() => {
      setAplicados(filtros);
      setPage(1);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtros]);

  useEffect(() => {
    const id = ++peticion.current;
    setCargando(true);
    setError('');
    client
      .get('/beneficiarios/busqueda', { params: aParametros(aplicados, { page, pageSize: PAGE_SIZE }) })
      .then((r) => {
        if (id !== peticion.current) return; // llegó tarde: ya hay una búsqueda más nueva
        setDatos(r.data);
        setLastUpdated(new Date());
      })
      .catch((err) => id === peticion.current && setError(err.response?.data?.error || 'No se pudo consultar el padrón.'))
      .finally(() => id === peticion.current && setCargando(false));
  }, [aplicados, page]);

  function set(campo, valor) {
    setFiltros((f) => ({ ...f, [campo]: valor }));
  }

  function toggleGrado(g) {
    setFiltros((f) => ({ ...f, grados: f.grados.includes(g) ? f.grados.filter((x) => x !== g) : [...f.grados, g] }));
  }

  function toggleSomatometria(activo) {
    setFiltros((f) => ({
      ...f,
      somatometria: activo,
      pesoMin: activo ? (f.pesoMin ?? limites.peso.min) : f.pesoMin,
      pesoMax: activo ? (f.pesoMax ?? limites.peso.max) : f.pesoMax,
      tallaMin: activo ? (f.tallaMin ?? limites.talla.min) : f.tallaMin,
      tallaMax: activo ? (f.tallaMax ?? limites.talla.max) : f.tallaMax,
    }));
  }

  function handleApplyFilters(e) {
    e.preventDefault();
    setAplicados(filtros);
    setPage(1);
  }

  function handleClear() {
    setFiltros(FILTROS_INICIALES);
    setAplicados(FILTROS_INICIALES);
    setPage(1);
  }

  const cicloConsultado = datos?.ciclo || opciones?.cicloActual || '';
  const total = datos?.total ?? 0;
  const filas = datos?.filas || [];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const resumen = datos?.resumen || { conExpediente: 0, conSomatometria: 0, bajo: 0, normal: 0, sobrepeso: 0 };
  const escuelaPorCct = useMemo(() => new Map(escuelas.map((e) => [e.cct, e])), [escuelas]);

  const chips = useMemo(() => {
    const list = [];
    const f = aplicados;
    if (f.q.trim()) list.push({ label: 'Alumno', value: f.q.trim() });
    if (f.cct) list.push({ label: 'Plantel', value: escuelaPorCct.get(f.cct)?.nombre ? `${escuelaPorCct.get(f.cct).nombre} (${f.cct})` : f.cct });
    if (f.localidad) list.push({ label: 'Localidad', value: f.localidad });
    if (f.nivel) list.push({ label: 'Nivel', value: f.nivel });
    if (f.turno) list.push({ label: 'Turno', value: f.turno });
    if (f.grados.length) list.push({ label: 'Grados', value: [...f.grados].sort().map((g) => `${g}°`).join(', ') });
    if (f.estatus !== 'activo') list.push({ label: 'Estatus', value: f.estatus === 'todos' ? 'Todos' : 'Inactivo' });
    if (f.registro.length) list.push({ label: 'Estado de registro', value: f.registro.map(etiquetaEstado).join(', ') });
    if (f.expediente !== 'todos') list.push({ label: 'Expediente', value: `${f.expediente === 'con' ? 'Con expediente' : 'Pendiente'} (${cicloConsultado})` });
    else if (f.ciclo && f.ciclo !== opciones?.cicloActual) list.push({ label: 'Ciclo', value: f.ciclo });
    if (f.somatometria) {
      list.push({ label: 'Peso', value: `${f.pesoMin} - ${f.pesoMax} kg` });
      list.push({ label: 'Talla', value: `${f.tallaMin} - ${f.tallaMax} cm` });
    }
    return list;
  }, [aplicados, escuelaPorCct, cicloConsultado, opciones]);

  // Exportación: todo el resultado filtrado (no solo la página visible).
  async function obtenerTodo() {
    const { data } = await client.get('/beneficiarios/busqueda', { params: aParametros(aplicados, { pageSize: 'todos' }) });
    return data;
  }

  function filaCsv(b) {
    const imc = b.imc === null ? null : Number(b.imc);
    return [
      b.curp,
      fullName(b),
      b.escuela_nombre || '',
      b.escuela_cct || '',
      b.nivel || '',
      b.turno || '',
      b.localidad || '',
      b.grado ? `${b.grado}°` : '',
      b.grupo || '',
      b.peso ?? '',
      b.talla ?? '',
      imc === null ? '' : imc.toFixed(1),
      classifyImc(imc).label,
      b.expediente_id ? `Con expediente (${b.expediente_fecha?.slice(0, 10)})` : 'Pendiente',
      b.activo ? 'Activo' : 'Inactivo',
      etiquetaEstado(b.estado_registro),
    ];
  }
  const ENCABEZADOS = ['CURP', 'Nombre', 'Escuela', 'CCT', 'Nivel', 'Turno', 'Localidad', 'Grado', 'Grupo', 'Peso (kg)', 'Talla (cm)', 'IMC',
    'Estatus Nutricional', `Expediente ${cicloConsultado}`, 'Estatus Registro', 'Estado de registro (ciclo vigente)'];

  async function exportar(conResumen) {
    if (exportando) return;
    setExportando(true);
    try {
      const todo = await obtenerTodo();
      const r = todo.resumen;
      const encabezado = conResumen
        ? [
            ['Reporte de Búsqueda Avanzada - Padrón Escolar DIF San Felipe del Progreso'],
            [`Generado: ${new Date().toLocaleString('es-MX')} · Ciclo ${todo.ciclo}`],
            [`Filtros: ${chips.length ? chips.map((c) => `${c.label}: ${c.value}`).join(' · ') : 'ninguno'}`],
            [],
            ['Resumen del resultado filtrado'],
            ['Indicador', 'Porcentaje', 'Casos'],
            ['Alumnos encontrados', '', todo.total],
            ['Con Expediente Integral en el ciclo', `${pct(r.conExpediente, todo.total).toFixed(1)}%`, r.conExpediente],
            ['Con somatometría registrada', `${pct(r.conSomatometria, todo.total).toFixed(1)}%`, r.conSomatometria],
            ['Normopeso (de los medidos)', `${pct(r.normal, r.conSomatometria).toFixed(1)}%`, r.normal],
            ['Sobrepeso (de los medidos)', `${pct(r.sobrepeso, r.conSomatometria).toFixed(1)}%`, r.sobrepeso],
            ['Riesgo bajo peso (de los medidos)', `${pct(r.bajo, r.conSomatometria).toFixed(1)}%`, r.bajo],
            ...Object.keys(ESTADOS_REGISTRO).map((e) => [
              `Estado: ${ESTADOS_REGISTRO[e].etiqueta}`,
              `${pct(r.estados?.[e] || 0, todo.total).toFixed(1)}%`,
              r.estados?.[e] || 0,
            ]),
            [],
          ]
        : [];
      downloadCsv(conResumen ? 'reporte-busqueda-avanzada-dif.csv' : 'busqueda-avanzada-resultados.csv', [
        ...encabezado,
        ENCABEZADOS,
        ...todo.filas.map(filaCsv),
      ]);
    } catch {
      setError('No se pudo generar el archivo de exportación.');
    } finally {
      setExportando(false);
    }
  }

  const sinMedidas = (medidas?.conSomatometria ?? 0) === 0;

  return (
    <AppLayout>
      <div className="flex w-full flex-col gap-space-lg">
        {/* Hero */}
        <div className="relative flex flex-col gap-space-md overflow-hidden rounded-xl bg-pure-white p-space-lg shadow-sm md:flex-row md:items-end md:justify-between">
          <div className="z-10 flex max-w-3xl flex-col gap-space-xs">
            <div className="flex items-center gap-space-xs font-label-sm text-label-sm uppercase tracking-wider text-secondary">
              <span className="material-symbols-outlined text-[16px]">travel_explore</span>
              <span>Sistema de Focalización e Indicadores DIF</span>
            </div>
            <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary">Búsqueda Avanzada del Padrón Escolar</h1>
            <p className="font-body-md text-body-md text-on-surface-variant">
              Filtrado multidimensional del padrón real (carga del padrón y Registro por PDF): plantel, nivel, turno, grado,
              estatus, expediente del ciclo y somatometría de niñas y niños del Programa de Desayunos Escolares.
            </p>
          </div>
          <div className="z-10 flex items-center gap-space-sm">
            <div className="flex flex-col items-end text-right">
              <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Ciclo Escolar Vigente</span>
              <span className="font-data-mono-md text-data-mono-md font-bold text-primary">{opciones?.cicloActual || '—'}</span>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <span className="material-symbols-outlined text-[22px]">calendar_today</span>
            </div>
          </div>
          <div className="pointer-events-none absolute -bottom-10 -right-8 h-44 w-44 rounded-full bg-primary-fixed/40 blur-2xl" />
        </div>

        <div className="flex w-full flex-col items-start gap-space-lg min-[1360px]:flex-row">
          {/* Filters panel */}
          <aside className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl bg-pure-white shadow-md min-[1360px]:w-[300px] 2xl:w-[320px]">
            <div className="flex items-center justify-between bg-primary-container px-space-md py-space-sm text-on-primary">
              <div className="flex items-center gap-space-xs">
                <span className="material-symbols-outlined text-[20px] text-warm-sand">tune</span>
                <span className="font-headline-sm text-[18px] text-pure-white">Filtros Analíticos</span>
              </div>
              <span className="rounded bg-deep-wine-dark px-2 py-0.5 font-data-mono-sm text-data-mono-sm text-warm-sand">{chips.length} ACTIVOS</span>
            </div>

            <form className="grid gap-space-md p-space-md md:grid-cols-2 md:gap-x-space-lg min-[1360px]:flex min-[1360px]:flex-col" onSubmit={handleApplyFilters}>
              {/* Alumno */}
              <div className="flex flex-col gap-space-xs">
                <label className="flex items-center gap-1 font-label-md text-label-md text-primary" htmlFor="qInput">
                  <span className="material-symbols-outlined text-[16px]">person_search</span>
                  Alumno
                </label>
                <div className="relative">
                  <input
                    id="qInput"
                    type="search"
                    value={filtros.q}
                    onChange={(e) => set('q', e.target.value)}
                    placeholder="Nombre, apellidos o CURP"
                    className="h-[42px] w-full rounded bg-surface pl-space-sm pr-8 font-body-sm text-body-sm text-on-surface shadow-inner outline-none focus:bg-pure-white"
                  />
                  <span className="material-symbols-outlined pointer-events-none absolute right-2.5 top-2.5 text-[18px] text-on-surface-variant">search</span>
                </div>
              </div>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Plantel y ubicación */}
              <div className="flex flex-col gap-space-xs">
                <span className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">location_on</span>
                  Plantel y Ubicación
                </span>
                <label className="mt-1 font-label-sm text-label-sm text-on-surface-variant" htmlFor="cctSelect">
                  Escuela o CCT
                </label>
                <select
                  id="cctSelect"
                  value={filtros.cct}
                  onChange={(e) => set('cct', e.target.value)}
                  className="h-[42px] rounded bg-surface px-space-sm font-body-sm text-body-sm text-on-surface outline-none"
                >
                  <option value="">Todos los planteles</option>
                  {escuelas
                    .filter((e) => (!filtros.nivel || e.nivel === filtros.nivel) && (!filtros.turno || e.turno === filtros.turno) && (!filtros.localidad || e.localidad === filtros.localidad))
                    .map((e) => (
                      <option key={e.cct} value={e.cct}>
                        {e.nombre} · {e.cct}
                      </option>
                    ))}
                </select>
                <label className="mt-1 font-label-sm text-label-sm text-on-surface-variant" htmlFor="localidadSelect">
                  Localidad
                </label>
                <select
                  id="localidadSelect"
                  value={filtros.localidad}
                  onChange={(e) => set('localidad', e.target.value)}
                  className="h-[42px] rounded bg-surface px-space-sm font-body-sm text-body-sm text-on-surface outline-none"
                >
                  <option value="">Todas las localidades</option>
                  {(opciones?.localidades || []).map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Nivel, turno y grado */}
              <div className="flex flex-col gap-space-xs">
                <span className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">school</span>
                  Nivel, Turno y Grado
                </span>
                <div className="mt-1 grid grid-cols-2 gap-space-xs">
                  <div className="flex flex-col gap-1">
                    <label className="font-label-sm text-label-sm text-on-surface-variant" htmlFor="eduLevel">
                      Nivel
                    </label>
                    <select
                      id="eduLevel"
                      value={filtros.nivel}
                      onChange={(e) => set('nivel', e.target.value)}
                      className="h-[42px] rounded bg-surface px-space-sm font-body-sm text-body-sm text-on-surface outline-none"
                    >
                      <option value="">Todos</option>
                      {(opciones?.niveles || []).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="font-label-sm text-label-sm text-on-surface-variant" htmlFor="turnoSelect">
                      Turno
                    </label>
                    <select
                      id="turnoSelect"
                      value={filtros.turno}
                      onChange={(e) => set('turno', e.target.value)}
                      className="h-[42px] rounded bg-surface px-space-sm font-body-sm text-body-sm text-on-surface outline-none"
                    >
                      <option value="">Todos</option>
                      {(opciones?.turnos || []).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="mt-2 flex flex-col gap-1.5">
                  <span className="font-label-sm text-label-sm text-on-surface-variant">Grados</span>
                  <div className="grid grid-cols-6 gap-1">
                    {(opciones?.grados || []).map((g) => {
                      const active = filtros.grados.includes(g);
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => toggleGrado(g)}
                          aria-pressed={active}
                          className={`flex h-8 items-center justify-center rounded font-label-sm text-label-sm transition-colors ${
                            active ? 'bg-primary-container font-bold text-on-primary shadow-sm' : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                          }`}
                        >
                          {g}°
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Estatus */}
              <div className="flex flex-col gap-space-xs">
                <span className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">verified</span>
                  Estatus en el Padrón
                </span>
                <div className="mt-1 flex items-center gap-space-md">
                  {ESTATUS.map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-center gap-1.5 font-body-sm text-body-sm ${filtros.estatus === opt.value ? 'text-on-surface' : 'text-on-surface-variant'}`}
                    >
                      <input
                        type="radio"
                        name="status_reg"
                        value={opt.value}
                        checked={filtros.estatus === opt.value}
                        onChange={(e) => set('estatus', e.target.value)}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Estado de registro (services/estadoRegistro.js: siempre del ciclo vigente) */}
              <fieldset className="flex flex-col gap-space-xs">
                <legend className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">timeline</span>
                  Estado de Registro
                </legend>
                <div className="mt-1 flex flex-col gap-1">
                  {ETAPAS_REGISTRO.map((e) => (
                    <label
                      key={e}
                      title={ESTADOS_REGISTRO[e].descripcion}
                      className={`flex cursor-pointer items-center gap-1.5 font-body-sm text-body-sm ${filtros.registro.includes(e) ? 'text-on-surface' : 'text-on-surface-variant'}`}
                    >
                      <input
                        type="checkbox"
                        checked={filtros.registro.includes(e)}
                        onChange={() =>
                          set('registro', filtros.registro.includes(e) ? filtros.registro.filter((x) => x !== e) : [...filtros.registro, e])
                        }
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                      <span>{ESTADOS_REGISTRO[e].etiqueta}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Ciclo y expediente */}
              <div className="flex flex-col gap-space-xs">
                <span className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">folder_shared</span>
                  Ciclo y Expediente Integral
                </span>
                <label className="mt-1 font-label-sm text-label-sm text-on-surface-variant" htmlFor="cicloSelect">
                  Ciclo escolar
                </label>
                <select
                  id="cicloSelect"
                  value={filtros.ciclo}
                  onChange={(e) => set('ciclo', e.target.value)}
                  className="h-[42px] rounded bg-surface px-space-sm font-body-sm text-body-sm text-on-surface outline-none"
                >
                  {ciclos.map((c, i) => (
                    <option key={c} value={i === 0 ? '' : c}>
                      {c}
                      {i === 0 ? ' (vigente)' : ''}
                    </option>
                  ))}
                </select>
                <div className="mt-1 flex flex-wrap items-center gap-x-space-md gap-y-1">
                  {EXPEDIENTE.map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-center gap-1.5 font-body-sm text-body-sm ${filtros.expediente === opt.value ? 'text-on-surface' : 'text-on-surface-variant'}`}
                    >
                      <input
                        type="radio"
                        name="expediente"
                        value={opt.value}
                        checked={filtros.expediente === opt.value}
                        onChange={(e) => set('expediente', e.target.value)}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="my-1 h-[1px] w-full bg-border-subtle md:hidden min-[1360px]:block" />

              {/* Somatometría */}
              <div className="flex flex-col gap-space-sm">
                <span className="flex items-center gap-1 font-label-md text-label-md text-primary">
                  <span className="material-symbols-outlined text-[16px]">straighten</span>
                  Antropometría Nutricional
                </span>
                <label className={`flex items-start gap-2 font-body-sm text-body-sm ${sinMedidas ? 'text-on-surface-variant/60' : 'cursor-pointer text-on-surface'}`}>
                  <input
                    type="checkbox"
                    checked={filtros.somatometria}
                    disabled={sinMedidas}
                    onChange={(e) => toggleSomatometria(e.target.checked)}
                    className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
                  />
                  <span>
                    Filtrar por peso y talla
                    <span className="block font-body-sm text-[12px] text-on-surface-variant">
                      {sinMedidas
                        ? 'Ningún alumno tiene somatometría registrada todavía.'
                        : `Solo alumnos con medición registrada (${(medidas?.conSomatometria ?? 0).toLocaleString('es-MX')} en el padrón).`}
                    </span>
                  </span>
                </label>
                {filtros.somatometria && (
                  <>
                    <RangoDoble
                      etiqueta="Rango de Peso"
                      unidad="kg"
                      limites={limites.peso}
                      min={filtros.pesoMin}
                      max={filtros.pesoMax}
                      onMin={(v) => set('pesoMin', Math.min(v, filtros.pesoMax))}
                      onMax={(v) => set('pesoMax', Math.max(v, filtros.pesoMin))}
                    />
                    <RangoDoble
                      etiqueta="Rango de Talla"
                      unidad="cm"
                      limites={limites.talla}
                      min={filtros.tallaMin}
                      max={filtros.tallaMax}
                      onMin={(v) => set('tallaMin', Math.min(v, filtros.tallaMax))}
                      onMax={(v) => set('tallaMax', Math.max(v, filtros.tallaMin))}
                    />
                  </>
                )}
              </div>

              <div className="flex flex-col gap-2 pt-2 md:col-span-2 md:flex-row min-[1360px]:flex-col">
                <button
                  type="submit"
                  className="flex h-10 w-full items-center justify-center gap-2 rounded bg-primary-container font-label-md text-label-md text-on-primary shadow transition-colors hover:bg-deep-wine-dark"
                >
                  <span className="material-symbols-outlined text-[18px]">filter_alt</span>
                  Aplicar Filtros
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded bg-surface-container font-label-md text-label-md text-on-surface-variant transition-colors hover:bg-surface-container-high"
                >
                  <span className="material-symbols-outlined text-[18px]">restart_alt</span>
                  Limpiar Parámetros
                </button>
              </div>
            </form>
          </aside>

          {/* Results */}
          <div className="flex min-w-0 w-full flex-1 flex-col gap-space-md">
            <div className="flex flex-col items-start justify-between gap-space-md rounded-xl bg-pure-white p-space-md shadow-sm md:flex-row md:items-center">
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-space-sm">
                  <span className="flex items-center gap-1.5 rounded-full bg-[#BF216B] px-3 py-1 font-label-md text-label-md text-pure-white shadow-sm">
                    <span className={`material-symbols-outlined text-[16px] ${cargando ? 'motion-safe:animate-spin' : ''}`}>
                      {cargando ? 'progress_activity' : 'groups'}
                    </span>
                    {total.toLocaleString('es-MX')} beneficiario{total === 1 ? '' : 's'} encontrado{total === 1 ? '' : 's'}
                  </span>
                  <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                    Actualizado hoy a las {lastUpdated.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                  <span className="font-semibold text-on-surface">Filtros aplicados:</span>
                  {chips.length === 0 && <span>Ninguno (alumnos activos de todo el padrón)</span>}
                  {chips.map((chip, i) => (
                    <span key={chip.label} className="flex items-center gap-2">
                      {i > 0 && <span>•</span>}
                      <span className="rounded bg-surface-container px-2 py-0.5 font-data-mono-sm text-data-mono-sm text-on-surface">
                        {chip.label}: {chip.value}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-space-sm self-end md:self-auto">
                <button
                  type="button"
                  onClick={() => exportar(false)}
                  disabled={exportando || total === 0}
                  className="flex h-10 items-center gap-1.5 rounded bg-surface px-3 font-label-md text-label-md text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[18px] text-tertiary-container">description</span>
                  Exportar CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportar(true)}
                  disabled={exportando || total === 0}
                  className="flex h-10 items-center gap-1.5 rounded bg-tertiary-container px-space-md font-label-md text-label-md text-pure-white shadow-sm transition-colors hover:bg-gold-hover disabled:opacity-50"
                >
                  <span className={`material-symbols-outlined text-[18px] text-warm-sand ${exportando ? 'motion-safe:animate-spin' : ''}`}>
                    {exportando ? 'progress_activity' : 'download'}
                  </span>
                  Descargar Reporte (CSV)
                </button>
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">
                <span aria-hidden="true" className="material-symbols-outlined text-[18px]">error</span>
                {error}
              </div>
            )}

            <div className="flex flex-col overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left font-body-sm text-body-sm" aria-busy={cargando}>
                  <thead className="bg-surface-container font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                    <tr>
                      <th className="px-3 py-3.5 font-bold" scope="col">Alumno / CURP</th>
                      <th className="px-3 py-3.5 font-bold" scope="col">Escuela / CCT</th>
                      <th className="px-2 py-3.5 text-center font-bold" scope="col">Grado</th>
                      <th className="px-2 py-3.5 text-right font-bold" scope="col">
                        Peso / Talla
                      </th>
                      <th className="px-2 py-3.5 text-center font-bold" scope="col">Semáforo IMC</th>
                      <th className="px-3 py-3.5 text-center font-bold" scope="col">
                        Expediente
                        <span className="block font-data-mono-sm text-data-mono-sm normal-case tracking-normal">{cicloConsultado}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`text-on-surface transition-opacity ${cargando ? 'opacity-60' : ''}`}>
                    {!cargando && filas.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-12">
                          <div className="flex flex-col items-center gap-2 text-center text-on-surface-variant">
                            <span className="material-symbols-outlined text-[40px] text-outline-variant">person_search</span>
                            <p className="font-label-md text-label-md font-semibold text-on-surface">No se encontraron beneficiarios</p>
                            <p className="max-w-sm font-body-sm text-body-sm">Ajuste el plantel, el grado, el estatus, el expediente o los rangos de peso y talla.</p>
                          </div>
                        </td>
                      </tr>
                    )}
                    {filas.map((b, i) => {
                      const imc = b.imc === null ? null : Number(b.imc);
                      const cls = classifyImc(imc);
                      return (
                        <tr key={b.id} className={`transition-colors hover:bg-surface-container-low/70 ${i % 2 === 1 ? 'bg-surface-container-low/30' : ''}`}>
                          <td className="min-w-[170px] px-3 py-3.5 font-medium">
                            <div className="flex flex-col">
                              <span className="font-semibold text-on-surface">{apellidosNombre(b)}</span>
                              <span className="font-data-mono-md text-data-mono-md font-semibold text-primary">{b.curp || '—'}</span>
                              <span className="mt-0.5">
                                <EstadoRegistroBadge estado={b.estado_registro} className="!px-1.5 !py-0.5 !text-[11px]" />
                              </span>
                              {b.tutor_nombre && (
                                <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">Tutor: {b.tutor_nombre}</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex flex-col">
                              <span className="max-w-[170px] truncate font-medium 2xl:max-w-[220px]" title={b.escuela_nombre || ''}>
                                {b.escuela_nombre || 'Sin asignar'}
                              </span>
                              <span className="whitespace-nowrap font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                                {b.escuela_cct ? `CCT: ${b.escuela_cct}` : '—'}
                              </span>
                              {b.turno && <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">{b.turno}</span>}
                            </div>
                          </td>
                          <td className="px-2 py-3.5 text-center">
                            <span className="inline-block whitespace-nowrap rounded bg-surface-container px-2 py-0.5 font-data-mono-sm text-data-mono-sm font-semibold">
                              {b.grado ? `${b.grado}°` : '—'}
                              {b.grupo ? ` - ${b.grupo}` : ''}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3.5 text-right font-data-mono-md text-data-mono-md">
                            {b.peso === null && b.talla === null ? (
                              '—'
                            ) : (
                              <div className="flex flex-col">
                                <span>{b.peso ?? '—'} kg</span>
                                <span className="text-on-surface-variant">{b.talla ?? '—'} cm</span>
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-3.5 text-center">
                            <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-label-sm text-label-sm font-semibold ${cls.badgeClass}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${cls.dotClass}`} />
                              {cls.label}
                              {imc !== null ? ` (${imc.toFixed(1)})` : ''}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <span
                                className={`rounded-full px-2 py-0.5 font-label-sm text-label-sm ${
                                  b.expediente_id ? 'bg-status-success/10 font-semibold text-status-success' : 'bg-surface-container text-on-surface-variant'
                                }`}
                              >
                                {b.expediente_id ? 'Integrado' : 'Pendiente'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setViewingRow(b)}
                                title="Ver Ficha Técnica"
                                aria-label={`Ver ficha técnica de ${fullName(b)}`}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-label-sm text-label-sm text-primary transition-colors hover:bg-surface-container"
                              >
                                <span className="material-symbols-outlined text-[18px]">badge</span>
                                <span>Ficha</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-col items-center justify-between gap-space-md bg-surface-container-low/40 p-space-md sm:flex-row">
                <div className="flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                  <span>Mostrando registros</span>
                  <span className="font-data-mono-sm text-data-mono-sm font-semibold text-on-surface">
                    {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} a {Math.min(page * PAGE_SIZE, total)}
                  </span>
                  <span>de</span>
                  <span className="font-data-mono-sm text-data-mono-sm font-semibold text-on-surface">{total.toLocaleString('es-MX')}</span>
                  <span className="hidden sm:inline">alumnos filtrados</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={page <= 1 || cargando}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="flex h-8 items-center gap-1 rounded bg-surface px-2.5 font-label-sm text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">chevron_left</span>
                    Anterior
                  </button>
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => Math.min(Math.max(1, page - 2), Math.max(1, totalPages - 4)) + i).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setPage(n)}
                      aria-current={n === page ? 'page' : undefined}
                      className={`h-8 min-w-8 rounded px-1 font-data-mono-sm text-data-mono-sm transition-colors ${
                        n === page ? 'bg-primary-container font-semibold text-on-primary shadow-sm' : 'bg-surface text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={page >= totalPages || cargando}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="flex h-8 items-center gap-1 rounded bg-surface px-2.5 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container disabled:opacity-50"
                  >
                    Siguiente
                    <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-space-md md:grid-cols-4">
              <SummaryCard
                icon="folder_shared"
                iconColor="text-primary"
                iconBg="bg-primary/10"
                value={`${pct(resumen.conExpediente, total).toFixed(1)}%`}
                label="Expediente Integral"
                sub={`${resumen.conExpediente.toLocaleString('es-MX')} de ${total.toLocaleString('es-MX')} en ${cicloConsultado}`}
                subColor="text-primary"
              />
              <SummaryCard
                icon="favorite"
                iconColor="text-status-success"
                iconBg="bg-status-success/10"
                value={`${pct(resumen.normal, resumen.conSomatometria).toFixed(1)}%`}
                label="Normopeso en Muestra"
                sub={`${resumen.normal} de ${resumen.conSomatometria} con medición`}
                subColor="text-status-success"
              />
              <SummaryCard
                icon="warning"
                iconColor="text-[#BF216B]"
                iconBg="bg-[#BF216B]/10"
                value={`${pct(resumen.sobrepeso, resumen.conSomatometria).toFixed(1)}%`}
                label="Alerta de Sobrepeso"
                sub={`${resumen.sobrepeso} casos prioritarios`}
                subColor="text-[#BF216B]"
              />
              <SummaryCard
                icon="emergency"
                iconColor="text-status-warning"
                iconBg="bg-warm-sand/30"
                value={`${pct(resumen.bajo, resumen.conSomatometria).toFixed(1)}%`}
                label="Riesgo Bajo Peso"
                sub={`${resumen.bajo} con seguimiento nutricio`}
                subColor="text-status-warning"
              />
            </div>
            {total > 0 && resumen.conSomatometria < total && (
              <p className="font-body-sm text-[12px] text-on-surface-variant">
                El semáforo IMC se calcula solo con los {resumen.conSomatometria.toLocaleString('es-MX')} alumnos que tienen peso y talla registrados
                (Registro por PDF); el padrón cargado por Excel no incluye somatometría.
              </p>
            )}
          </div>
        </div>
      </div>

      {viewingRow && <FichaModal row={viewingRow} ciclo={cicloConsultado} onClose={() => setViewingRow(null)} />}
    </AppLayout>
  );
}

function RangoDoble({ etiqueta, unidad, limites, min, max, onMin, onMax }) {
  return (
    <div className="flex flex-col gap-1 rounded bg-surface-container-low p-2.5">
      <div className="flex items-center justify-between">
        <span className="font-label-sm text-label-sm text-on-surface-variant">{etiqueta}</span>
        <span className="font-data-mono-sm text-data-mono-sm font-semibold text-primary">
          {min} {unidad} - {max} {unidad}
        </span>
      </div>
      <div className="relative py-2">
        <input
          type="range"
          min={limites.min}
          max={limites.max}
          value={min}
          onChange={(e) => onMin(Number(e.target.value))}
          aria-label={`${etiqueta}: mínimo`}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-warm-sand accent-primary"
        />
        <input
          type="range"
          min={limites.min}
          max={limites.max}
          value={max}
          onChange={(e) => onMax(Number(e.target.value))}
          aria-label={`${etiqueta}: máximo`}
          className="mt-1 h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-warm-sand accent-primary"
        />
      </div>
      <div className="flex justify-between font-data-mono-sm text-[10px] text-on-surface-variant">
        <span>
          {limites.min} {unidad}
        </span>
        <span>
          {Math.round((limites.min + limites.max) / 2)} {unidad}
        </span>
        <span>
          {limites.max} {unidad}
        </span>
      </div>
    </div>
  );
}

function SummaryCard({ icon, iconColor, iconBg, value, label, sub, subColor }) {
  return (
    <div className="flex items-center gap-space-md rounded-xl bg-pure-white p-space-md shadow-sm">
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${iconBg} ${iconColor}`}>
        <span className="material-symbols-outlined text-[26px]">{icon}</span>
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="font-headline-sm text-headline-sm leading-none text-on-surface">{value}</span>
        <span className="mt-1 font-label-sm text-label-sm uppercase text-on-surface-variant">{label}</span>
        <span className={`font-data-mono-sm text-data-mono-sm font-medium ${subColor}`}>{sub}</span>
      </div>
    </div>
  );
}

function FichaModal({ row, ciclo, onClose }) {
  const imc = row.imc === null ? null : Number(row.imc);
  const cls = classifyImc(imc);
  const iniciales = `${row.nombre?.[0] || ''}${row.apellido_paterno?.[0] || ''}`.toUpperCase();

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="ficha-titulo" className="my-auto w-full max-w-lg overflow-hidden rounded-xl bg-pure-white shadow-2xl">
        <div className="flex items-center justify-between bg-primary-container p-space-md text-on-primary">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">badge</span>
            <h3 id="ficha-titulo" className="font-headline-sm text-headline-sm text-on-primary">
              Ficha Técnica de Beneficiario
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded p-1 text-pure-white hover:text-warm-sand">
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        <div className="flex flex-col gap-space-md p-space-lg">
          <div className="flex items-center gap-space-md rounded bg-surface-container-low p-space-sm">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-fixed font-headline-sm text-headline-sm text-primary-container">
              {iniciales || '—'}
            </div>
            <div className="flex min-w-0 flex-col">
              <h4 className="font-headline-sm text-headline-sm text-on-surface">{fullName(row)}</h4>
              <span className="font-data-mono-sm text-data-mono-sm text-primary">{row.curp || 'Sin CURP'}</span>
            </div>
            <div className="ml-auto">
              {row.activo ? (
                <span className="rounded bg-secondary px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-pure-white">Activo</span>
              ) : (
                <span className="rounded bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-on-surface-variant">Inactivo</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-space-md">
            <InfoBlock label="Escuela" value={row.escuela_nombre} sub={row.escuela_cct} />
            <InfoBlock label="Nivel y Turno" value={[row.nivel, row.turno].filter(Boolean).join(' · ')} />
            <InfoBlock label="Grado y Grupo" value={row.grado ? `${row.grado}°${row.grupo ? ` - Grupo ${row.grupo}` : ''}` : null} />
            <InfoBlock label="Localidad" value={row.localidad} />
            <InfoBlock label="Peso" value={row.peso !== null ? `${row.peso} kg` : null} />
            <InfoBlock label="Talla" value={row.talla !== null ? `${row.talla} cm` : null} />
            <InfoBlock label="Tutor" value={row.tutor_nombre} />
            <InfoBlock
              label={`Expediente ${ciclo}`}
              value={row.expediente_id ? `Integrado (${row.expediente_fecha?.slice(0, 10)})` : 'Pendiente'}
            />
          </div>

          <div className={`flex items-center justify-between rounded-lg p-space-sm ${cls.badgeClass}`}>
            <span className="font-label-md text-label-md font-semibold">Semáforo Nutricional (IMC)</span>
            <span className="inline-flex items-center gap-1.5 font-label-md text-label-md font-bold">
              <span className={`h-2 w-2 rounded-full ${cls.dotClass}`} />
              {cls.label}
              {imc !== null ? ` (${imc.toFixed(1)})` : ''}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-space-sm bg-surface-container-low p-space-md">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high"
          >
            Cerrar
          </button>
          <Link
            to={`/beneficiarios/${row.id}#expediente-digital`}
            className="flex h-9 items-center gap-1 rounded bg-primary-container px-space-md font-label-md text-label-md text-on-primary no-underline transition-colors hover:bg-deep-wine-dark"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">folder_shared</span>
            Ver expediente completo
          </Link>
        </div>
      </div>
    </div>
  );
}

function InfoBlock({ label, value, sub }) {
  return (
    <div className="flex flex-col rounded bg-surface-container p-2.5">
      <span className="font-label-sm text-[11px] font-semibold uppercase text-on-surface-variant">{label}</span>
      <span className="font-label-md text-label-md font-semibold text-on-surface">{value || '—'}</span>
      {sub && <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">CCT: {sub}</span>}
    </div>
  );
}
