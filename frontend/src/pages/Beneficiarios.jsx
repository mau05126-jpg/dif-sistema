import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage } from '../utils/roles.js';
import { GRADOS } from '../data/escuelas.js';
import { ESTADOS_REGISTRO, EstadoRegistroBadge, etiquetaEstado } from '../components/EstadoRegistro.jsx';

const PAGE_SIZE = 10;

// Mismos campos que la ficha de Registro por PDF (columnas COLUMNAS_FICHA del backend);
// escuela_nombre no se captura: el servidor lo toma del catálogo de escuelas.
const EMPTY_FORM = {
  nombre: '',
  apellido_paterno: '',
  apellido_materno: '',
  curp: '',
  fecha_nacimiento: '',
  genero: '',
  direccion: '',
  municipio: '',
  escuela_cct: '',
  grado: '',
  grupo: '',
  peso: '',
  talla: '',
  tutor_nombre: '',
  tutor_curp: '',
  tutor_telefono: '',
};

// Dígito verificador de la CURP (misma regla que el backend y que RegistroPdf.jsx).
const DIC_CURP = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
function curpValida(curp) {
  if (!/^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{5}[A-Z\d]\d$/.test(curp)) return false;
  let suma = 0;
  for (let i = 0; i < 17; i += 1) suma += DIC_CURP.indexOf(curp[i]) * (18 - i);
  return (10 - (suma % 10)) % 10 === Number(curp[17]);
}

// Error del backend "campo: mensaje" -> { campo: mensaje }
function erroresPorCampo(errores = []) {
  return Object.fromEntries(
    errores.map((e) => {
      const i = e.indexOf(':');
      return i > 0 ? [e.slice(0, i).trim(), e.slice(i + 1).trim()] : ['_general', e];
    })
  );
}

// Minúsculas y sin acentos, para comparar "López" con "LOPEZ".
function sinAcentos(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function fullName(b) {
  return [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
}

function downloadCsv(filename, headers, rows) {
  const lines = [headers, ...rows].map((r) =>
    r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
  );
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function Beneficiarios() {
  const { user } = useAuth();
  const canWrite = canManage(user?.rol);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [allRows, setAllRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  const [search, setSearch] = useState('');
  const [cctFilter, setCctFilter] = useState('all');
  const [gradoFilter, setGradoFilter] = useState('all');
  // ?registro=<estado> llega desde el panel de Estado de Registro del Inicio.
  const [estadoFilter, setEstadoFilter] = useState(() => (ESTADOS_REGISTRO[searchParams.get('registro')] ? searchParams.get('registro') : 'all'));
  const [page, setPage] = useState(1);

  const [modalMode, setModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingRow, setEditingRow] = useState(null);

  // Catálogo real de planteles (tabla `escuelas`) para el filtro de CCT y el formulario.
  const [escuelas, setEscuelas] = useState([]);
  const escuelaPorCct = useMemo(() => new Map(escuelas.map((e) => [e.cct, e])), [escuelas]);

  const searchRef = useRef(null);

  useEffect(() => {
    client
      .get('/escuelas')
      .then((res) => setEscuelas(res.data))
      .catch(() => setEscuelas([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await client.get('/beneficiarios', { params: { estado: 'all' } });
      setAllRows(data);
    } catch {
      setError('No se pudo cargar el padrón de beneficiarios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (searchParams.get('nuevo') === '1' && canWrite) {
      setModalMode('create');
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showNotice(type, message) {
    setNotice({ type, message });
    setTimeout(() => setNotice(null), 3200);
  }

  function comingSoon(label) {
    showNotice('info', `${label}: módulo en desarrollo`);
  }

  // ---- Client-side filtering, mirroring the mockup's own JS filter logic ----
  // Búsqueda por palabras, en cualquier orden y sin distinguir acentos ni mayúsculas
  // (misma regla que GET /api/beneficiarios?q=): "lopez juan" encuentra a JUAN LUIS LÓPEZ.
  const textoDeBusqueda = useMemo(
    () =>
      new Map(
        allRows.map((b) => [
          b.id,
          sinAcentos([b.nombre, b.apellido_paterno, b.apellido_materno, b.curp, b.escuela_cct, b.escuela_nombre, b.tutor_nombre].filter(Boolean).join(' ')),
        ])
      ),
    [allRows]
  );
  const filteredRows = useMemo(() => {
    const palabras = sinAcentos(search).split(/\s+/).filter(Boolean);
    return allRows.filter((b) => {
      const texto = textoDeBusqueda.get(b.id) || '';
      const matchesQuery = palabras.every((p) => texto.includes(p));
      const matchesCct = cctFilter === 'all' || b.escuela_cct === cctFilter;
      const matchesGrado = gradoFilter === 'all' || b.grado === gradoFilter;
      // "activo"/"inactivo" filtran por vigencia; los demás valores, por estado de registro.
      const matchesEstado =
        estadoFilter === 'all' ||
        (estadoFilter === 'activo' ? b.activo === 1 : estadoFilter === 'inactivo' ? b.activo === 0 : b.estado_registro === estadoFilter);
      return matchesQuery && matchesCct && matchesGrado && matchesEstado;
    });
  }, [allRows, textoDeBusqueda, search, cctFilter, gradoFilter, estadoFilter]);

  useEffect(() => setPage(1), [search, cctFilter, gradoFilter, estadoFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pageRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function clearFilters() {
    setSearch('');
    setCctFilter('all');
    setGradoFilter('all');
    setEstadoFilter('all');
    searchRef.current?.focus();
  }

  // ---- Header / hero metrics (real, derived from the loaded padrón) ----
  const activos = useMemo(() => allRows.filter((r) => r.activo === 1), [allRows]);
  const plantelesActivos = useMemo(
    () => new Set(activos.map((r) => r.escuela_cct).filter(Boolean)).size,
    [activos]
  );
  const conCurp = activos.filter((r) => r.curp).length;
  const porEstado = useMemo(() => {
    const cuenta = { preregistro: 0, registro_completo: 0, documentacion_entregada: 0, baja: 0 };
    for (const r of allRows) if (r.estado_registro in cuenta) cuenta[r.estado_registro] += 1;
    return cuenta;
  }, [allRows]);
  const bajas = allRows.filter((r) => r.activo === 0).length;

  async function handleDelete(row) {
    if (!window.confirm(`¿Confirma dar de baja del padrón escolar a ${fullName(row)}?`)) return;
    try {
      await client.delete(`/beneficiarios/${row.id}`);
      showNotice('success', `${fullName(row)} fue dado de baja del padrón.`);
      load();
    } catch {
      showNotice('error', 'No se pudo procesar la baja del beneficiario.');
    }
  }

  function openCreate() {
    setEditingRow(null);
    setModalMode('create');
  }

  function openEdit(row) {
    setEditingRow(row);
    setModalMode('edit');
  }

  function closeModal() {
    setModalMode(null);
    setEditingRow(null);
  }

  // Misma ficha, validación y cruce con el padrón que el Registro por PDF.
  async function handleSave(formValues) {
    let data;
    if (modalMode === 'edit' && editingRow) {
      ({ data } = await client.put(`/beneficiarios/${editingRow.id}/ficha`, formValues));
      showNotice('success', `${fullName(data.beneficiario)} fue actualizado correctamente.`);
    } else {
      ({ data } = await client.post('/beneficiarios/registro-manual', formValues));
      showNotice(
        'success',
        data.accion === 'creado'
          ? 'Beneficiario registrado exitosamente en el Padrón Escolar DIF 2026.'
          : `${fullName(data.beneficiario)} ya estaba en el padrón; se actualizaron sus datos.`
      );
    }
    await load();
    return data;
  }

  function exportExcel() {
    downloadCsv(
      'padron-beneficiarios-dif.csv',
      ['CURP', 'Nombre Completo', 'Escuela', 'CCT', 'Grado', 'Grupo', 'Tutor', 'Estado', 'Estado de registro'],
      filteredRows.map((b) => [
        b.curp,
        fullName(b),
        b.escuela_nombre,
        b.escuela_cct,
        b.grado,
        b.grupo,
        b.tutor_nombre,
        b.activo ? 'Activo' : 'Inactivo',
        etiquetaEstado(b.estado_registro),
      ])
    );
  }

  return (
    <AppLayout>
      {notice && (
        <div
          className={`fixed right-6 top-20 z-[60] flex items-center gap-2 rounded px-4 py-3 text-sm font-medium shadow-lg ${
            notice.type === 'success'
              ? 'bg-status-success text-pure-white'
              : notice.type === 'error'
                ? 'bg-status-danger text-pure-white'
                : 'bg-on-surface text-pure-white'
          }`}
        >
          {notice.message}
        </div>
      )}

      <div className="flex w-full flex-col">
        {/* Hero */}
        <div className="relative mb-space-lg overflow-hidden rounded-xl bg-pure-white p-space-lg shadow-sm">
          <div className="pointer-events-none absolute -right-16 -top-16 h-80 w-80 rounded-full bg-primary/5 blur-3xl" />
          <div className="pointer-events-none absolute right-32 top-8 hidden opacity-10 lg:block">
            <span className="material-symbols-outlined text-[140px] text-primary">inventory_2</span>
          </div>
          <div className="relative z-10 flex flex-col gap-space-lg xl:flex-row xl:items-center xl:justify-between">
            <div className="flex max-w-3xl flex-col gap-space-xs">
              <div className="mb-1 flex flex-wrap items-center gap-space-sm">
                <span className="rounded bg-primary-container px-space-sm py-0.5 font-label-sm text-label-sm uppercase tracking-wider text-warm-sand">
                  Programa Desayunos Escolares DIF
                </span>
                <span className="rounded bg-secondary px-space-sm py-0.5 font-label-sm text-label-sm font-semibold uppercase tracking-wider text-pure-white shadow-sm">
                  Padrón Validado 2026
                </span>
                <span className="flex items-center gap-1 rounded bg-surface-container-low px-space-sm py-0.5 font-data-mono-sm text-data-mono-sm text-status-success">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-status-success" /> Cierre Bimestral
                  Autorizado
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary">
                Gestión de Beneficiarios
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant">
                Padrón nominal del subsistema alimentario escolar en San Felipe del Progreso, Estado de México.
                Registro verificado contra RENAPO y catálogo oficial CCT de educación básica.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-space-md sm:flex-nowrap">
              <div className="flex min-w-[210px] items-center gap-space-md rounded-lg bg-surface-container-low p-space-md shadow-sm">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <span className="material-symbols-outlined text-[28px]">family_restroom</span>
                </div>
                <div className="flex flex-col">
                  <span className="font-headline-md text-headline-md font-bold leading-none text-primary">
                    {activos.length.toLocaleString('es-MX')}
                  </span>
                  <span className="mt-1 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                    Niñas y Niños Registrados
                  </span>
                </div>
              </div>
              <div className="flex min-w-[170px] items-center gap-space-md rounded-lg bg-surface-container-low p-space-md shadow-sm">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-warm-sand/20 text-tertiary">
                  <span className="material-symbols-outlined text-[26px]">school</span>
                </div>
                <div className="flex flex-col">
                  <span className="font-headline-md text-headline-md font-bold leading-none text-tertiary">
                    {plantelesActivos}
                  </span>
                  <span className="mt-1 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                    Planteles CCT Activos
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Spark strip (real, derived) */}
        <div className="mb-space-lg grid grid-cols-1 gap-space-md md:grid-cols-3">
          <SparkCard
            label="CURP Registrada"
            value={`${conCurp} / ${activos.length}`}
            sub={`${activos.length ? ((conCurp / activos.length) * 100).toFixed(1) : '0.0'}% del padrón`}
            subColor="text-status-success"
            icon="verified"
            iconColor="text-status-success"
            iconBg="bg-status-success/10"
          />
          <SparkCard
            label="Documentación Entregada"
            value={`${porEstado.documentacion_entregada} / ${activos.length}`}
            sub={`Registro completo: ${porEstado.registro_completo} · Preregistro: ${porEstado.preregistro}`}
            subColor="text-status-warning"
            icon="fact_check"
            iconColor="text-tertiary"
            iconBg="bg-warm-sand/20"
          />
          <SparkCard
            label="Bajas del Ciclo"
            value={bajas.toLocaleString('es-MX')}
            sub="Vigencia: Ciclo 2025-2026"
            subColor="text-on-surface-variant"
            icon="person_off"
            iconColor="text-status-danger"
            iconBg="bg-error-container"
          />
        </div>

        {/* Toolbar */}
        <div className="flex flex-col gap-space-md rounded-t-xl bg-pure-white p-space-md shadow-sm">
          <div className="flex flex-col gap-space-md lg:flex-row lg:items-center lg:justify-between">
            <div className="relative min-w-[280px] flex-1">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">
                search
              </span>
              <input
                ref={searchRef}
                id="search-input"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
                placeholder="Buscar por CURP, Nombre o CCT..."
                className="h-[42px] w-full rounded bg-surface-container-low pl-10 pr-space-md font-body-md text-body-md text-on-surface shadow-inner outline-none transition-colors placeholder:text-on-surface-variant focus:bg-pure-white focus:ring-2 focus:ring-primary"
              />
            </div>
            <div className="flex flex-wrap items-center gap-space-sm">
              {canWrite && (
              <button
                type="button"
                onClick={openCreate}
                className="flex h-[42px] items-center gap-space-xs rounded bg-primary-container px-space-md font-label-md text-label-md text-on-primary shadow-sm transition-[background-color,box-shadow] duration-200 hover:bg-deep-wine-dark hover:shadow-md active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
              >
                <span className="material-symbols-outlined text-[20px]">person_add</span>
                <span>+ Nuevo Beneficiario</span>
              </button>
              )}
              {canWrite && (
                <button
                  type="button"
                  onClick={() => navigate('/beneficiarios/registro-pdf')}
                  className="flex h-[42px] items-center gap-space-xs rounded bg-pure-white px-space-md font-label-md text-label-md text-primary-container shadow-sm transition-colors hover:bg-primary-fixed/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                  style={{ boxShadow: 'inset 0 0 0 1.5px #8C1642' }}
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[20px]">document_scanner</span>
                  <span>Registro por PDF</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  navigate(cctFilter !== 'all' ? `/escuelas?cct=${encodeURIComponent(cctFilter)}#repositorio` : '/escuelas#repositorio')
                }
                className="flex h-[42px] items-center gap-space-xs rounded bg-pure-white px-space-md font-label-md text-label-md text-primary shadow-sm transition-colors hover:bg-surface-container"
                style={{ boxShadow: 'inset 0 0 0 1.5px #D9BFA0' }}
              >
                <span className="material-symbols-outlined text-[20px] text-warm-sand">folder_special</span>
                <span>📁 Biblioteca Digital CCT</span>
              </button>
              <div className="flex items-center gap-1 rounded bg-surface-container-low p-1">
                <button
                  type="button"
                  onClick={() => comingSoon('Descargar PDF')}
                  title="Descargar Padrón Oficial en Formato PDF"
                  className="flex h-[34px] items-center gap-1 rounded bg-pure-white px-space-sm font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-container"
                >
                  <span className="material-symbols-outlined text-[18px] text-status-danger">picture_as_pdf</span>
                  <span className="hidden xl:inline">Descargar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={exportExcel}
                  title="Exportar el listado filtrado a CSV"
                  className="flex h-[34px] items-center gap-1 rounded bg-pure-white px-space-sm font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-container"
                >
                  <span className="material-symbols-outlined text-[18px] text-status-success">table_view</span>
                  <span className="hidden xl:inline">Exportar Excel (.xlsx)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="grid grid-cols-1 items-center gap-space-sm pt-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-cct" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Plantel Educativo / CCT
              </label>
              <div className="relative">
                <select
                  id="filter-cct"
                  value={cctFilter}
                  onChange={(e) => setCctFilter(e.target.value)}
                  className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low pl-space-sm pr-8 font-body-sm text-body-sm text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="all">Todos los planteles ({plantelesActivos})</option>
                  {escuelas.map((e) => (
                    <option key={e.cct} value={e.cct}>
                      {e.cct} - {e.nombre}
                    </option>
                  ))}
                </select>
                <span className="material-symbols-outlined pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">
                  expand_more
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-grade" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Grado Escolar
              </label>
              <div className="relative">
                <select
                  id="filter-grade"
                  value={gradoFilter}
                  onChange={(e) => setGradoFilter(e.target.value)}
                  className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low pl-space-sm pr-8 font-body-sm text-body-sm text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="all">Todos (1° a 6° Primaria)</option>
                  {GRADOS.map((g) => (
                    <option key={g} value={g}>
                      {g}° Grado Primaria
                    </option>
                  ))}
                </select>
                <span className="material-symbols-outlined pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">
                  expand_more
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-status" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Estatus en Padrón
              </label>
              <div className="relative">
                <select
                  id="filter-status"
                  value={estadoFilter}
                  onChange={(e) => setEstadoFilter(e.target.value)}
                  className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low pl-space-sm pr-8 font-body-sm text-body-sm text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="all">Todos los estados</option>
                  <option value="activo">Activo (Vigente)</option>
                  <option value="inactivo">Inactivo / Baja</option>
                  <optgroup label="Estado de registro">
                    {['preregistro', 'registro_completo', 'documentacion_entregada'].map((e) => (
                      <option key={e} value={e}>
                        {ESTADOS_REGISTRO[e].etiqueta} ({porEstado[e]})
                      </option>
                    ))}
                  </optgroup>
                </select>
                <span className="material-symbols-outlined pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">
                  expand_more
                </span>
              </div>
            </div>
            <div className="flex flex-col justify-end gap-1">
              <button
                type="button"
                onClick={clearFilters}
                className="flex h-[40px] items-center justify-center gap-space-xs rounded bg-surface-container-low px-space-md font-label-md text-label-md text-on-surface-variant transition-colors hover:bg-surface-container-high"
              >
                <span className="material-symbols-outlined text-[18px]">filter_alt_off</span>
                <span>Limpiar Filtros</span>
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="bg-pure-white px-space-md py-space-sm">
            <div className="rounded bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">
              {error}
            </div>
          </div>
        )}

        {/* Table */}
        <div className="w-full overflow-x-auto bg-pure-white shadow-sm">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-primary-container text-on-primary">
                <th className="px-space-md py-space-md font-label-md text-label-md font-semibold tracking-wider">
                  CURP ALUMNO
                </th>
                <th className="px-space-md py-space-md font-label-md text-label-md font-semibold tracking-wider">
                  NOMBRE COMPLETO DEL ALUMNO
                </th>
                <th className="px-space-md py-space-md font-label-md text-label-md font-semibold tracking-wider">
                  ESCUELA / CCT OFICIAL
                </th>
                <th className="px-space-md py-space-md text-center font-label-md text-label-md font-semibold tracking-wider">
                  GRADO / GPO
                </th>
                <th className="px-space-md py-space-md text-center font-label-md text-label-md font-semibold tracking-wider">
                  ESTADO
                </th>
                <th className="px-space-md py-space-md text-right font-label-md text-label-md font-semibold tracking-wider">
                  ACCIONES
                </th>
              </tr>
            </thead>
            <tbody>
              {loading &&
                [0, 1, 2, 3, 4].map((i) => (
                  <tr key={i} aria-hidden="true" className={i % 2 === 0 ? 'bg-pure-white' : 'bg-surface-container-low/40'}>
                    {['w-36', 'w-48', 'w-40', 'mx-auto w-12', 'mx-auto w-16', 'ml-auto w-28'].map((w, j) => (
                      <td key={j} className="px-space-md py-4">
                        <div className={`h-3.5 rounded bg-surface-container motion-safe:animate-pulse ${w}`} />
                      </td>
                    ))}
                  </tr>
                ))}
              {!loading && pageRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-space-md py-12">
                    <div className="flex flex-col items-center gap-2 text-center text-on-surface-variant">
                      <span className="material-symbols-outlined text-[40px] text-outline-variant">
                        person_search
                      </span>
                      <p className="font-label-md text-label-md font-semibold text-on-surface">
                        No se encontraron beneficiarios
                      </p>
                      <p className="max-w-sm font-body-sm text-body-sm">
                        Intente ajustar la búsqueda o los filtros de plantel, grado y estatus.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
              {!loading &&
                pageRows.map((row, i) => (
                  <tr
                    key={row.id}
                    className={`transition-colors hover:bg-surface-container-low ${
                      i % 2 === 0 ? 'bg-pure-white' : 'bg-surface-container-low/40'
                    }`}
                  >
                    <td className="whitespace-nowrap px-space-md py-3">
                      <span className="font-data-mono-md text-data-mono-md font-semibold tracking-wider text-primary">
                        {row.curp || '—'}
                      </span>
                    </td>
                    <td className="px-space-md py-3">
                      <div className="flex flex-col">
                        <span className="font-body-md text-body-md font-medium text-on-surface">
                          {fullName(row).toUpperCase()}
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Tutor: {row.tutor_nombre || 'Sin registrar'}
                        </span>
                      </div>
                    </td>
                    <td className="px-space-md py-3">
                      <div className="flex flex-col">
                        <span className="font-body-sm text-body-sm font-semibold text-on-surface">
                          {row.escuela_nombre || 'Sin asignar'}
                        </span>
                        {row.escuela_cct && (
                          <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                            CCT: {row.escuela_cct}
                            {escuelaPorCct.get(row.escuela_cct)?.turno ? ` · ${escuelaPorCct.get(row.escuela_cct).turno}` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-space-md py-3 text-center">
                      <span className="rounded bg-surface-container px-2 py-0.5 font-label-md text-label-md text-on-surface">
                        {row.grado ? `${row.grado}°` : '—'} {row.grupo ? `"${row.grupo.toUpperCase()}"` : ''}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-space-md py-3 text-center">
                      <EstadoRegistroBadge estado={row.estado_registro} />
                    </td>
                    <td className="whitespace-nowrap px-space-md py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/beneficiarios/${row.id}`)}
                          title="Ver perfil e historial de expedientes"
                          className="cursor-pointer rounded bg-surface-container-low px-2 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                        >
                          Ver
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            title="Editar Datos"
                            className="cursor-pointer rounded bg-surface-container-low px-2 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            Editar
                          </button>
                        )}
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => handleDelete(row)}
                            title="Eliminar Registro"
                            aria-label={`Eliminar a ${fullName(row)} del padrón`}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded bg-error-container text-status-danger transition-colors hover:bg-status-danger hover:text-pure-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger"
                          >
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex flex-col items-center justify-between gap-space-md rounded-b-xl bg-pure-white px-space-lg py-space-md shadow-sm sm:flex-row">
          <div className="flex items-center gap-space-sm">
            <span className="font-body-sm text-body-sm text-on-surface-variant">
              Mostrando{' '}
              <strong className="font-semibold text-on-surface">
                {filteredRows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} a{' '}
                {Math.min(page * PAGE_SIZE, filteredRows.length)}
              </strong>{' '}
              de <strong className="font-semibold text-primary">{filteredRows.length.toLocaleString('es-MX')} registros</strong>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="flex h-8 items-center gap-1 rounded bg-surface-container-low px-space-sm font-label-sm text-label-sm text-on-surface-variant transition-colors hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="material-symbols-outlined text-[16px]">chevron_left</span>
              <span>Anterior</span>
            </button>
            <div className="mx-1 flex items-center gap-1">
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .slice(Math.max(0, page - 3), Math.max(0, page - 3) + 5)
                .map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPage(n)}
                    aria-current={n === page ? 'page' : undefined}
                    className={`flex h-8 w-8 items-center justify-center rounded font-data-mono-md text-data-mono-md transition-colors ${
                      n === page
                        ? 'bg-primary text-on-primary shadow-xs'
                        : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    {n}
                  </button>
                ))}
            </div>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="flex h-8 items-center gap-1 rounded bg-surface-container-low px-space-sm font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>Siguiente</span>
              <span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>
          </div>
        </div>
      </div>

      {modalMode && (
        <BeneficiaryModal mode={modalMode} initial={editingRow} escuelas={escuelas} onClose={closeModal} onSave={handleSave} />
      )}

    </AppLayout>
  );
}

function SparkCard({ label, value, sub, subColor, icon, iconColor, iconBg }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-pure-white p-space-md shadow-sm transition-shadow duration-200 hover:shadow-md">
      <div className="flex flex-col">
        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{label}</span>
        <span className="mt-1 font-data-mono-lg text-data-mono-lg font-bold text-on-surface">{value}</span>
        <span className={`mt-0.5 font-label-sm text-label-sm font-medium ${subColor}`}>{sub}</span>
      </div>
      <div className={`flex h-10 w-10 items-center justify-center rounded-full ${iconBg} ${iconColor}`}>
        <span className="material-symbols-outlined text-[24px]">{icon}</span>
      </div>
    </div>
  );
}

function BeneficiaryModal({ mode, initial, escuelas, onClose, onSave }) {
  const [form, setForm] = useState(() =>
    initial
      ? Object.fromEntries(Object.keys(EMPTY_FORM).map((k) => [k, initial[k] == null ? '' : String(initial[k])]))
      : EMPTY_FORM
  );
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [resultado, setResultado] = useState(null);
  const escuelaPorCct = useMemo(() => new Map(escuelas.map((e) => [e.cct, e])), [escuelas]);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Con advertencias del cruce con el padrón el modal queda abierto para leerlas.
  useEffect(() => {
    if (!success || resultado?.advertencias?.length) return undefined;
    const t = setTimeout(onClose, 1400);
    return () => clearTimeout(t);
  }, [success, resultado, onClose]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  // Mismas reglas que la ficha de Registro por PDF (el servidor vuelve a validar todo).
  function validate() {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'Requerido';
    if (!form.apellido_paterno.trim()) errs.apellido_paterno = 'Requerido';
    if (!form.curp.trim()) errs.curp = 'Requerida para identificar al beneficiario';
    else if (!curpValida(form.curp.trim())) errs.curp = 'Dígito verificador o formato incorrecto';
    if (form.tutor_curp && !curpValida(form.tutor_curp.trim())) errs.tutor_curp = 'Dígito verificador o formato incorrecto';
    if (form.curp && form.tutor_curp && form.curp === form.tutor_curp) errs.tutor_curp = 'No puede ser igual a la del alumno';
    const nivel = escuelaPorCct.get(form.escuela_cct)?.nivel;
    if (form.grado && /preescolar|secundaria/i.test(nivel || '') && Number(form.grado) > 3) errs.grado = `${nivel} solo tiene 3 grados`;
    if (form.tutor_telefono && !/^\d{10}$/.test(form.tutor_telefono)) errs.tutor_telefono = 'Debe tener 10 dígitos';
    const kg = Number(form.peso);
    if (form.peso !== '' && (Number.isNaN(kg) || kg < 8 || kg > 150)) errs.peso = 'Entre 8 y 150 kg';
    const cm = Number(form.talla);
    if (form.talla !== '' && (Number.isNaN(cm) || cm < 50 || cm > 220)) errs.talla = 'Entre 50 y 220 cm';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    if (!validate()) return;
    setSaving(true);
    try {
      setResultado(await onSave(form));
      setSuccess(true);
    } catch (err) {
      const d = err.response?.data;
      const porCampo = erroresPorCampo(d?.errores);
      setFieldErrors(porCampo);
      setFormError(
        porCampo._general || (d?.errores?.length ? 'Corrija los campos marcados y vuelva a guardar.' : d?.error) ||
          'No se pudo guardar el registro. Intente nuevamente.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="my-auto flex w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-pure-white shadow-2xl">
        <div className="flex items-center justify-between bg-primary-container p-space-md text-on-primary">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">person_add</span>
            <div>
              <h3 className="font-headline-sm text-headline-sm leading-tight text-on-primary">
                {mode === 'edit' ? 'Editar Beneficiario' : 'Registrar Nuevo Beneficiario'}
              </h3>
              <p className="font-data-mono-sm text-data-mono-sm text-warm-sand">
                Padrón Escolar de Desayunos Calientes y Fríos • Sistema DIF
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-1 text-pure-white transition-colors hover:text-warm-sand"
          >
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        {formError && (
          <div className="mx-space-lg mt-space-md rounded bg-error-container px-space-sm py-space-sm font-body-sm text-body-sm text-on-error-container">
            {formError}
          </div>
        )}

        {success ? (
          <div className="m-space-lg flex flex-col gap-space-sm">
            <div className="flex items-center gap-2 rounded bg-status-success/10 px-space-md py-space-md font-label-md text-label-md font-semibold text-status-success">
              <span className="material-symbols-outlined">check_circle</span>
              {mode === 'edit'
                ? 'Beneficiario actualizado correctamente.'
                : resultado?.accion === 'actualizado'
                  ? 'El alumno ya estaba en el padrón: se actualizaron sus datos.'
                  : 'Beneficiario registrado exitosamente en el Padrón Escolar DIF 2026.'}
            </div>
            {resultado?.vinculacion?.descripcion && (
              <p className="font-body-sm text-body-sm text-on-surface-variant">{resultado.vinculacion.descripcion}</p>
            )}
            {resultado?.advertencias?.map((a) => (
              <div
                key={a}
                className="flex items-start gap-2 rounded bg-tertiary-fixed/30 px-space-md py-space-sm font-body-sm text-body-sm text-on-surface"
              >
                <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[18px] text-status-warning">warning</span>
                <span>{a}</span>
              </div>
            ))}
            {resultado?.advertencias?.length > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-[40px] cursor-pointer rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark"
                >
                  Entendido
                </button>
              </div>
            )}
          </div>
        ) : (
          <form className="flex flex-col gap-space-md overflow-y-auto p-space-lg" onSubmit={handleSubmit}>
            <div className="flex items-start gap-space-sm rounded-lg bg-tertiary-fixed/30 p-space-md">
              <span className="material-symbols-outlined mt-0.5 shrink-0 text-[20px] text-status-warning">info</span>
              <div className="flex flex-col text-on-surface">
                <span className="font-label-md text-label-md">Criterio de Validación Estatal</span>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Los campos marcados con asterisco rojo (<span className="font-semibold text-status-danger">*</span>)
                  son de carácter obligatorio para la validación ante el DIF Estatal y la dispersión de raciones.
                </p>
              </div>
            </div>

            <Seccion titulo="Datos del alumno" icono="child_care">
              <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                <Field label="Nombre(s)" required error={fieldErrors.nombre}>
                  <input
                    className={inputClass(fieldErrors.nombre) + ' uppercase'}
                    maxLength={255}
                    value={form.nombre}
                    onChange={(e) => set('nombre', e.target.value.toUpperCase())}
                    placeholder="Ej: JOSÉ MANUEL"
                  />
                </Field>
                <Field label="Primer apellido" required error={fieldErrors.apellido_paterno}>
                  <input
                    className={inputClass(fieldErrors.apellido_paterno) + ' uppercase'}
                    maxLength={255}
                    value={form.apellido_paterno}
                    onChange={(e) => set('apellido_paterno', e.target.value.toUpperCase())}
                    placeholder="Ej: HERNÁNDEZ"
                  />
                </Field>
                <Field label="Segundo apellido" error={fieldErrors.apellido_materno}>
                  <input
                    className={inputClass(fieldErrors.apellido_materno) + ' uppercase'}
                    maxLength={255}
                    value={form.apellido_materno}
                    onChange={(e) => set('apellido_materno', e.target.value.toUpperCase())}
                    placeholder="Ej: CRUZ"
                  />
                </Field>
                <Field label="CURP del alumno" required error={fieldErrors.curp}>
                  <input
                    className={inputClass(fieldErrors.curp) + ' font-data-mono-md text-data-mono-md uppercase tracking-wider'}
                    maxLength={18}
                    value={form.curp}
                    onChange={(e) => set('curp', e.target.value.toUpperCase().trim())}
                    placeholder="EJ: HECJ150428HMCXNR02"
                  />
                </Field>
                <Field label="Fecha de nacimiento" error={fieldErrors.fecha_nacimiento}>
                  <input
                    type="date"
                    className={inputClass(fieldErrors.fecha_nacimiento)}
                    value={form.fecha_nacimiento}
                    onChange={(e) => set('fecha_nacimiento', e.target.value)}
                  />
                </Field>
                <Field label="Género" error={fieldErrors.genero}>
                  <select className={inputClass(fieldErrors.genero)} value={form.genero} onChange={(e) => set('genero', e.target.value)}>
                    <option value="">Seleccionar...</option>
                    <option value="Masculino">Masculino</option>
                    <option value="Femenino">Femenino</option>
                  </select>
                </Field>
              </div>
              <p className="mt-space-xs font-body-sm text-[11px] text-on-surface-variant">
                Si deja vacías la fecha de nacimiento o el género, se toman de la CURP.
              </p>
            </Seccion>

            <Seccion titulo="Domicilio del alumno" icono="home">
              <div className="grid grid-cols-1 gap-space-md md:grid-cols-3">
                <div className="md:col-span-2">
                  <Field label="Dirección (calle, número, colonia / barrio, C.P.)" error={fieldErrors.direccion}>
                    <input
                      className={inputClass(fieldErrors.direccion) + ' uppercase'}
                      maxLength={255}
                      value={form.direccion}
                      onChange={(e) => set('direccion', e.target.value.toUpperCase())}
                      placeholder="Calle, número, colonia, C.P."
                    />
                  </Field>
                </div>
                <Field label="Municipio" error={fieldErrors.municipio}>
                  <input
                    className={inputClass(fieldErrors.municipio) + ' uppercase'}
                    maxLength={255}
                    value={form.municipio}
                    onChange={(e) => set('municipio', e.target.value.toUpperCase())}
                    placeholder="SAN FELIPE DEL PROGRESO"
                  />
                </Field>
              </div>
            </Seccion>

            <Seccion titulo="Escuela y somatometría" icono="school">
              <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 md:grid-cols-4">
                <div className="sm:col-span-2">
                  <Field label="CCT de la escuela" error={fieldErrors.escuela_cct}>
                    <select
                      className={inputClass(fieldErrors.escuela_cct)}
                      value={form.escuela_cct}
                      onChange={(e) => set('escuela_cct', e.target.value)}
                    >
                      <option value="">Seleccionar plantel...</option>
                      {escuelas.map((esc) => (
                        <option key={esc.cct} value={esc.cct}>
                          {esc.cct} - {esc.nombre}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label="Grado" error={fieldErrors.grado}>
                  <select className={inputClass(fieldErrors.grado)} value={form.grado} onChange={(e) => set('grado', e.target.value)}>
                    <option value="">—</option>
                    {GRADOS.map((g) => (
                      <option key={g} value={g}>
                        {g}°
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Grupo" error={fieldErrors.grupo}>
                  <input
                    className={`${inputClass(fieldErrors.grupo)} text-center uppercase`}
                    maxLength={2}
                    value={form.grupo}
                    onChange={(e) => set('grupo', e.target.value.toUpperCase())}
                    placeholder="A"
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Peso (kg)" error={fieldErrors.peso}>
                    <input
                      type="number"
                      min="8"
                      max="150"
                      step="0.1"
                      className={inputClass(fieldErrors.peso) + ' font-data-mono-md text-data-mono-md'}
                      value={form.peso}
                      onChange={(e) => set('peso', e.target.value)}
                      placeholder="28.5"
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="Talla (cm)" error={fieldErrors.talla}>
                    <input
                      type="number"
                      min="50"
                      max="220"
                      step="0.1"
                      className={inputClass(fieldErrors.talla) + ' font-data-mono-md text-data-mono-md'}
                      value={form.talla}
                      onChange={(e) => set('talla', e.target.value)}
                      placeholder="124"
                    />
                  </Field>
                </div>
              </div>
            </Seccion>

            <Seccion titulo="Padre, madre o tutor" icono="family_restroom">
              <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                <div className="md:col-span-2">
                  <Field label="Nombre completo del tutor" error={fieldErrors.tutor_nombre}>
                    <input
                      className={inputClass(fieldErrors.tutor_nombre) + ' uppercase'}
                      maxLength={255}
                      value={form.tutor_nombre}
                      onChange={(e) => set('tutor_nombre', e.target.value.toUpperCase())}
                      placeholder="Ej: MARÍA ELENA CRUZ SEGUNDO"
                    />
                  </Field>
                </div>
                <Field label="CURP del tutor" error={fieldErrors.tutor_curp}>
                  <input
                    className={inputClass(fieldErrors.tutor_curp) + ' font-data-mono-md text-data-mono-md uppercase tracking-wider'}
                    maxLength={18}
                    value={form.tutor_curp}
                    onChange={(e) => set('tutor_curp', e.target.value.toUpperCase().trim())}
                    placeholder="TUTM800514MDFRRN01"
                  />
                </Field>
                <Field label="Teléfono del tutor (10 dígitos)" error={fieldErrors.tutor_telefono}>
                  <input
                    inputMode="numeric"
                    className={inputClass(fieldErrors.tutor_telefono) + ' font-data-mono-md text-data-mono-md'}
                    maxLength={10}
                    value={form.tutor_telefono}
                    onChange={(e) => set('tutor_telefono', e.target.value.replace(/\D/g, ''))}
                    placeholder="7121234567"
                  />
                </Field>
              </div>
            </Seccion>

            <div className="flex items-start gap-space-sm rounded-lg bg-warm-sand/20 p-space-md">
              <span className="material-symbols-outlined mt-0.5 text-[20px] text-tertiary">policy</span>
              <p className="font-label-sm text-label-sm leading-normal text-on-surface">
                Se valida y guarda igual que el Registro por PDF: si el alumno ya está en el padrón (por CURP, CURP salvo
                homoclave, o nombre y fecha de nacimiento) se actualizan sus datos en lugar de duplicarlo.
              </p>
            </div>

            <div className="flex items-center justify-end gap-space-sm pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-[40px] cursor-pointer rounded bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex h-[40px] cursor-pointer items-center gap-2 rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark disabled:cursor-wait disabled:opacity-70"
              >
                {saving && <span className="material-symbols-outlined animate-spin text-[18px]">progress_activity</span>}
                <span>{saving ? 'Guardando...' : 'Guardar y Vincular Cédula'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function Seccion({ titulo, icono, children }) {
  return (
    <div className="border-t border-border-subtle pt-space-md">
      <span className="mb-space-sm flex items-center gap-1 font-label-sm text-label-sm font-bold uppercase tracking-wider text-primary-container">
        <span aria-hidden="true" className="material-symbols-outlined text-[18px]">{icono}</span>
        {titulo}
      </span>
      {children}
    </div>
  );
}

function Field({ label, required, error, children }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
        {label} {required && <span className="font-bold text-status-danger">*</span>}
      </span>
      {children}
      {error && <span className="font-body-sm text-[11px] font-medium text-status-danger">{error}</span>}
    </label>
  );
}

function inputClass(error) {
  return `h-[42px] w-full rounded px-space-sm font-body-md text-body-md text-on-surface shadow-inner outline-none transition focus:ring-2 ${
    error ? 'bg-error-container/40 focus:ring-status-danger' : 'bg-surface-container-low focus:ring-primary'
  }`;
}
