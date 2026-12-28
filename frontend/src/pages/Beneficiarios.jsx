import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage } from '../utils/roles.js';
import { GRADOS } from '../utils/catalogos.js';
import { descargarExportacion } from '../utils/descargas.js';
import { cicloEscolarActual } from '../utils/cicloEscolar.js';
import { BeneficiaryModal } from '../components/FichaBeneficiario.jsx';
import { acumularEtapas, ESTADOS_REGISTRO, EstadoRegistroBadge } from '../components/EstadoRegistro.jsx';

const PAGE_SIZE = 10;
const SIN_RESUMEN = { activos: 0, plantelesActivos: 0, conCurp: 0, bajas: 0, estados: { preregistro: 0, registro_completo: 0, documentacion_entregada: 0, baja: 0 } };

function fullName(b) {
  return [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
}

export default function Beneficiarios() {
  const { user } = useAuth();
  const canWrite = canManage(user?.rol);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  // Solo la página visible: el servidor pagina, filtra y descifra (GET /beneficiarios?page=…).
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [resumen, setResumen] = useState(SIN_RESUMEN);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [exportando, setExportando] = useState(null);

  const [search, setSearch] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [cctFilter, setCctFilter] = useState('all');
  const [gradoFilter, setGradoFilter] = useState('all');
  // ?registro=<estado> llega desde el panel de Estado de Registro del Inicio.
  const [estadoFilter, setEstadoFilter] = useState(() => (ESTADOS_REGISTRO[searchParams.get('registro')] ? searchParams.get('registro') : 'all'));
  const [page, setPage] = useState(1);

  const [modalMode, setModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingRow, setEditingRow] = useState(null);

  // Catálogo real de planteles (tabla `escuelas`) para el filtro de CCT y el formulario.
  const [escuelas, setEscuelas] = useState([]);

  const searchRef = useRef(null);
  const peticion = useRef(0);

  useEffect(() => {
    client
      .get('/escuelas')
      .then((res) => setEscuelas(res.data))
      .catch(() => setEscuelas([]));
  }, []);

  // La búsqueda por texto va al servidor 350 ms después de la última tecla.
  useEffect(() => {
    const t = setTimeout(() => setBusqueda(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Filtros en el formato de GET /beneficiarios y POST /beneficiarios/exportar.
  // "activo"/"inactivo" filtran por vigencia; los demás valores, por estado de registro.
  const filtros = useMemo(
    () => ({
      q: busqueda || undefined,
      cct: cctFilter !== 'all' ? cctFilter : undefined,
      grado: gradoFilter !== 'all' ? gradoFilter : undefined,
      estado: estadoFilter === 'activo' || estadoFilter === 'inactivo' ? estadoFilter : 'all',
      registro: ESTADOS_REGISTRO[estadoFilter] ? estadoFilter : undefined,
    }),
    [busqueda, cctFilter, gradoFilter, estadoFilter]
  );

  useEffect(() => setPage(1), [filtros]);

  const load = useCallback(async () => {
    const id = ++peticion.current;
    setLoading(true);
    setError('');
    try {
      const { data } = await client.get('/beneficiarios', { params: { ...filtros, page, pageSize: PAGE_SIZE } });
      if (id !== peticion.current) return; // llegó tarde: ya se pidió otra página o filtro
      setRows(data.filas);
      setTotal(data.total);
      setResumen(data.resumen);
      if (data.page !== page) setPage(data.page);
    } catch {
      if (id === peticion.current) setError('No se pudo cargar el padrón de beneficiarios.');
    } finally {
      if (id === peticion.current) setLoading(false);
    }
  }, [filtros, page]);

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

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function clearFilters() {
    setSearch('');
    setBusqueda('');
    setCctFilter('all');
    setGradoFilter('all');
    setEstadoFilter('all');
    searchRef.current?.focus();
  }

  // ---- Métricas del encabezado: resumen del padrón completo calculado en el servidor ----
  const activos = resumen.activos;
  const plantelesActivos = resumen.plantelesActivos;
  const conCurp = resumen.conCurp;
  const porEstado = resumen.estados;
  const bajas = resumen.bajas;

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

  const closeModal = useCallback(() => {
    setModalMode(null);
    setEditingRow(null);
  }, []);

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

  // Exportación real (PDF o Excel .xlsx) del listado con los filtros vigentes; el
  // servidor la emite con folio y SHA-256 y la registra en Reportes Oficiales.
  async function exportar(formato) {
    setExportando(formato);
    try {
      const { folio } = await descargarExportacion('/beneficiarios/exportar', { formato, ...filtros });
      showNotice('success', `Padrón exportado en ${formato === 'pdf' ? 'PDF' : 'Excel'} · folio ${folio}`);
    } catch (err) {
      showNotice('error', err.message);
    } finally {
      setExportando(null);
    }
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
                    {activos.toLocaleString('es-MX')}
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
            value={`${conCurp.toLocaleString('es-MX')} / ${activos.toLocaleString('es-MX')}`}
            sub={`${activos ? ((conCurp / activos) * 100).toFixed(1) : '0.0'}% del padrón`}
            subColor="text-status-success"
            icon="verified"
            iconColor="text-status-success"
            iconBg="bg-status-success/10"
          />
          <SparkCard
            label="Documentación Entregada"
            value={`${porEstado.documentacion_entregada.toLocaleString('es-MX')} / ${activos.toLocaleString('es-MX')}`}
            sub={`Registro completo: ${acumularEtapas(porEstado).registro_completo} · Preregistro: ${porEstado.preregistro}`}
            subColor="text-status-warning"
            icon="fact_check"
            iconColor="text-tertiary"
            iconBg="bg-warm-sand/20"
          />
          <SparkCard
            label="Bajas del Ciclo"
            value={bajas.toLocaleString('es-MX')}
            sub={`Vigencia: Ciclo ${cicloEscolarActual()}`}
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
                placeholder="Buscar por nombre, CURP completa, CCT o escuela..."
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
                  onClick={() => exportar('pdf')}
                  disabled={Boolean(exportando)}
                  title="Descargar el padrón filtrado en PDF oficial (con folio y SHA-256)"
                  className="flex h-[34px] items-center gap-1 rounded bg-pure-white px-space-sm font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[18px] text-status-danger">
                    {exportando === 'pdf' ? 'progress_activity' : 'picture_as_pdf'}
                  </span>
                  <span className="hidden xl:inline">{exportando === 'pdf' ? 'Generando…' : 'Descargar PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportar('xlsx')}
                  disabled={Boolean(exportando)}
                  title="Exportar el padrón filtrado a Excel (.xlsx)"
                  className="flex h-[34px] items-center gap-1 rounded bg-pure-white px-space-sm font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:cursor-wait disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[18px] text-status-success">
                    {exportando === 'xlsx' ? 'progress_activity' : 'table_view'}
                  </span>
                  <span className="hidden xl:inline">{exportando === 'xlsx' ? 'Generando…' : 'Exportar Excel (.xlsx)'}</span>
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
                        {ESTADOS_REGISTRO[e].etiqueta}{e === 'registro_completo' ? ' sin expediente' : ''} ({porEstado[e]})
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
          <table className="tabla-tarjetas w-full border-collapse text-left">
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
              {!loading && rows.length === 0 && (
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
                rows.map((row, i) => (
                  <tr
                    key={row.id}
                    className={`transition-colors hover:bg-surface-container-low ${
                      i % 2 === 0 ? 'bg-pure-white' : 'bg-surface-container-low/40'
                    }`}
                  >
                    <td data-label="CURP" className="whitespace-nowrap px-space-md py-3">
                      <span className="font-data-mono-md text-data-mono-md font-semibold tracking-wider text-primary">
                        {row.curp || '—'}
                      </span>
                    </td>
                    <td data-label="Alumno" className="px-space-md py-3">
                      <div className="flex flex-col">
                        <span className="font-body-md text-body-md font-medium text-on-surface">
                          {fullName(row).toUpperCase()}
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Tutor: {row.tutor_nombre || 'Sin registrar'}
                        </span>
                      </div>
                    </td>
                    <td data-label="Escuela / CCT" className="px-space-md py-3">
                      <div className="flex flex-col">
                        <span className="font-body-sm text-body-sm font-semibold text-on-surface">
                          {row.escuela_nombre || 'Sin asignar'}
                        </span>
                        {row.escuela_cct && (
                          <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                            CCT: {row.escuela_cct}
                            {row.turno ? ` · ${row.turno}` : ''}
                            {row.ruta ? ` · Ruta ${row.ruta}` : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Grado / Gpo" className="px-space-md py-3 text-center">
                      <span className="rounded bg-surface-container px-2 py-0.5 font-label-md text-label-md text-on-surface">
                        {row.grado ? `${row.grado}°` : '—'} {row.grupo ? `"${row.grupo.toUpperCase()}"` : ''}
                      </span>
                    </td>
                    <td data-label="Estado" className="whitespace-nowrap px-space-md py-3 text-center">
                      <EstadoRegistroBadge estado={row.estado_registro} />
                    </td>
                    <td data-label="Acciones" className="whitespace-nowrap px-space-md py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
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
                {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} a{' '}
                {Math.min(page * PAGE_SIZE, total)}
              </strong>{' '}
              de <strong className="font-semibold text-primary">{total.toLocaleString('es-MX')} registros</strong>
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
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => Math.min(Math.max(1, page - 2), Math.max(1, totalPages - 4)) + i)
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
