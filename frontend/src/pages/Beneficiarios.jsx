import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import { ESCUELAS, GRADOS } from '../data/escuelas.js';

const PAGE_SIZE = 10;

const EMPTY_FORM = {
  nombre: '',
  apellido_paterno: '',
  apellido_materno: '',
  curp: '',
  escuela_cct: ESCUELAS[0].cct,
  escuela_nombre: ESCUELAS[0].nombre,
  grado: '3',
  grupo: '',
  tutor_nombre: '',
  telefono: '',
  municipio: '',
  fecha_nacimiento: '',
  genero: '',
  direccion: '',
  notas: '',
};

function fullName(b) {
  return [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
}

function initialsOf(nombre, apPaterno) {
  return `${nombre?.[0] || ''}${apPaterno?.[0] || ''}`.toUpperCase();
}

function escuelaTurno(cct) {
  return ESCUELAS.find((e) => e.cct === cct)?.turno || '';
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
  const [searchParams, setSearchParams] = useSearchParams();

  const [allRows, setAllRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  const [search, setSearch] = useState('');
  const [cctFilter, setCctFilter] = useState('all');
  const [gradoFilter, setGradoFilter] = useState('all');
  const [estadoFilter, setEstadoFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [modalMode, setModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingRow, setEditingRow] = useState(null);
  const [viewingRow, setViewingRow] = useState(null);
  const [viewingCasos, setViewingCasos] = useState([]);
  const [viewLoading, setViewLoading] = useState(false);

  const searchRef = useRef(null);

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
    if (searchParams.get('nuevo') === '1') {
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
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((b) => {
      const matchesQuery =
        !q ||
        [b.nombre, b.apellido_paterno, b.apellido_materno, b.curp, b.escuela_cct, b.escuela_nombre, b.tutor_nombre]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      const matchesCct = cctFilter === 'all' || b.escuela_cct === cctFilter;
      const matchesGrado = gradoFilter === 'all' || b.grado === gradoFilter;
      const matchesEstado =
        estadoFilter === 'all' || (estadoFilter === 'activo' ? b.activo === 1 : b.activo === 0);
      return matchesQuery && matchesCct && matchesGrado && matchesEstado;
    });
  }, [allRows, search, cctFilter, gradoFilter, estadoFilter]);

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
  const expedientesCompletos = activos.filter((r) => r.escuela_cct && r.grado && r.tutor_nombre).length;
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

  async function openView(row) {
    setViewingRow(row);
    setViewingCasos([]);
    setViewLoading(true);
    try {
      const [detail, casos] = await Promise.all([
        client.get(`/beneficiarios/${row.id}`),
        client.get(`/beneficiarios/${row.id}/casos`),
      ]);
      setViewingRow(detail.data);
      setViewingCasos(casos.data);
    } catch {
      // Keep the row data already on hand.
    } finally {
      setViewLoading(false);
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

  async function handleSave(formValues) {
    if (modalMode === 'edit' && editingRow) {
      await client.put(`/beneficiarios/${editingRow.id}`, formValues);
      showNotice('success', `${formValues.nombre} ${formValues.apellido_paterno} fue actualizado correctamente.`);
    } else {
      await client.post('/beneficiarios', formValues);
      showNotice('success', 'Beneficiario registrado exitosamente en el Padrón Escolar DIF 2026.');
    }
    await load();
  }

  function exportExcel() {
    downloadCsv(
      'padron-beneficiarios-dif.csv',
      ['CURP', 'Nombre Completo', 'Escuela', 'CCT', 'Grado', 'Grupo', 'Tutor', 'Estado'],
      filteredRows.map((b) => [
        b.curp,
        fullName(b),
        b.escuela_nombre,
        b.escuela_cct,
        b.grado,
        b.grupo,
        b.tutor_nombre,
        b.activo ? 'Activo' : 'Inactivo',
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
            label="Expedientes Completos"
            value={`${expedientesCompletos} / ${activos.length}`}
            sub="CCT, grado y tutor capturados"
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
                className="h-[42px] w-full rounded bg-surface-container-low pl-10 pr-space-md font-body-md text-body-md text-on-surface shadow-inner outline-none placeholder:text-on-surface-variant focus:bg-pure-white focus:ring-2 focus:ring-primary"
              />
            </div>
            <div className="flex flex-wrap items-center gap-space-sm">
              <button
                type="button"
                onClick={openCreate}
                className="flex h-[42px] items-center gap-space-xs rounded bg-primary-container px-space-md font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark"
              >
                <span className="material-symbols-outlined text-[20px]">person_add</span>
                <span>+ Nuevo Beneficiario</span>
              </button>
              <button
                type="button"
                onClick={() => comingSoon('Biblioteca Digital CCT')}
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
              <select
                id="filter-cct"
                value={cctFilter}
                onChange={(e) => setCctFilter(e.target.value)}
                className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low px-space-sm font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="all">Todos los planteles ({plantelesActivos})</option>
                {ESCUELAS.map((e) => (
                  <option key={e.cct} value={e.cct}>
                    {e.cct} - {e.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-grade" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Grado Escolar
              </label>
              <select
                id="filter-grade"
                value={gradoFilter}
                onChange={(e) => setGradoFilter(e.target.value)}
                className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low px-space-sm font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="all">Todos (1° a 6° Primaria)</option>
                {GRADOS.map((g) => (
                  <option key={g} value={g}>
                    {g}° Grado Primaria
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="filter-status" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Estatus en Padrón
              </label>
              <select
                id="filter-status"
                value={estadoFilter}
                onChange={(e) => setEstadoFilter(e.target.value)}
                className="h-[40px] w-full cursor-pointer appearance-none rounded bg-surface-container-low px-space-sm font-body-sm text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="all">Todos los estados</option>
                <option value="activo">Activo (Vigente)</option>
                <option value="inactivo">Inactivo / Baja</option>
              </select>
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
              {loading && (
                <tr>
                  <td colSpan={6} className="px-space-md py-10 text-center text-on-surface-variant">
                    <span className="inline-flex items-center gap-2">
                      <span className="material-symbols-outlined animate-spin">progress_activity</span>
                      Cargando padrón...
                    </span>
                  </td>
                </tr>
              )}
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
                            CCT: {row.escuela_cct} · {escuelaTurno(row.escuela_cct)}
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
                      {row.activo ? (
                        <span className="inline-flex items-center rounded bg-secondary px-2.5 py-1 font-label-sm text-label-sm font-semibold text-pure-white shadow-xs">
                          Activo
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded bg-surface-container-high px-2.5 py-1 font-label-sm text-label-sm font-semibold text-on-surface-variant shadow-xs">
                          Inactivo
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-space-md py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openView(row)}
                          title="Ver Ficha Técnica"
                          className="cursor-pointer rounded bg-surface-container-low px-2 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container"
                        >
                          Ver
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          title="Editar Datos"
                          className="cursor-pointer rounded bg-surface-container-low px-2 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => comingSoon('Expediente Digital CCT')}
                          title="Expediente Digital CCT"
                          className="cursor-pointer rounded bg-surface-container-low px-2 py-1 font-label-sm text-label-sm text-tertiary transition-colors hover:bg-warm-sand/20"
                        >
                          Expediente 📁
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(row)}
                          title="Eliminar Registro"
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded bg-error-container text-status-danger transition-colors hover:bg-status-danger hover:text-pure-white"
                        >
                          <span className="material-symbols-outlined text-[16px]">delete</span>
                        </button>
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
        <BeneficiaryModal mode={modalMode} initial={editingRow} onClose={closeModal} onSave={handleSave} />
      )}

      {viewingRow && (
        <DetailModal
          row={viewingRow}
          casos={viewingCasos}
          loading={viewLoading}
          onClose={() => setViewingRow(null)}
          onEdit={() => {
            const row = viewingRow;
            setViewingRow(null);
            openEdit(row);
          }}
        />
      )}
    </AppLayout>
  );
}

function SparkCard({ label, value, sub, subColor, icon, iconColor, iconBg }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-pure-white p-space-md shadow-sm">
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

function BeneficiaryModal({ mode, initial, onClose, onSave }) {
  const [form, setForm] = useState(() => (initial ? { ...EMPTY_FORM, ...initial } : EMPTY_FORM));
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!success) return undefined;
    const t = setTimeout(onClose, 1400);
    return () => clearTimeout(t);
  }, [success, onClose]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  function setEscuela(cct) {
    const esc = ESCUELAS.find((e) => e.cct === cct);
    setForm((f) => ({ ...f, escuela_cct: cct, escuela_nombre: esc?.nombre || '' }));
  }

  function validate() {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'Requerido';
    if (!form.apellido_paterno.trim()) errs.apellido_paterno = 'Requerido';
    if (form.curp && form.curp.trim().length !== 18) errs.curp = 'Debe tener 18 caracteres';
    if (!form.grupo.trim()) errs.grupo = 'Requerido';
    if (!form.tutor_nombre.trim()) errs.tutor_nombre = 'Requerido';
    if (form.telefono && !/^\d{7,10}$/.test(form.telefono.trim())) errs.telefono = 'Solo dígitos (7 a 10)';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    if (!validate()) return;
    setSaving(true);
    try {
      await onSave({ ...form, curp: form.curp ? form.curp.trim().toUpperCase() : null });
      setSuccess(true);
    } catch (err) {
      setFormError(err.response?.data?.error || 'No se pudo guardar el registro. Intente nuevamente.');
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
                {mode === 'edit' ? 'Editar Beneficiario Escolar' : 'Alta de Beneficiario Escolar'}
              </h3>
              <p className="font-data-mono-sm text-data-mono-sm text-warm-sand">
                Cotejo oficial con RENAPO y CCT San Felipe del Progreso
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
          <div className="m-space-lg flex items-center gap-2 rounded bg-status-success/10 px-space-md py-space-md font-label-md text-label-md font-semibold text-status-success">
            <span className="material-symbols-outlined">check_circle</span>
            {mode === 'edit'
              ? 'Beneficiario actualizado correctamente.'
              : 'Beneficiario registrado exitosamente en el Padrón Escolar DIF 2026.'}
          </div>
        ) : (
          <form className="flex flex-col gap-space-md overflow-y-auto p-space-lg" onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
              <Field label="CURP del Alumno (18 Caracteres)" error={fieldErrors.curp}>
                <input
                  className={inputClass(fieldErrors.curp) + ' font-data-mono-md text-data-mono-md uppercase tracking-wider'}
                  maxLength={18}
                  value={form.curp}
                  onChange={(e) => set('curp', e.target.value.toUpperCase())}
                  placeholder="EJ: HECJ150428HMCXNR02"
                />
              </Field>
              <Field label="Nombre(s) Completo(s)" required error={fieldErrors.nombre}>
                <input
                  className={inputClass(fieldErrors.nombre)}
                  value={form.nombre}
                  onChange={(e) => set('nombre', e.target.value)}
                  placeholder="Ej: José Manuel"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
              <Field label="Primer Apellido (Paterno)" required error={fieldErrors.apellido_paterno}>
                <input
                  className={inputClass(fieldErrors.apellido_paterno)}
                  value={form.apellido_paterno}
                  onChange={(e) => set('apellido_paterno', e.target.value)}
                  placeholder="Ej: Hernández"
                />
              </Field>
              <Field label="Segundo Apellido (Materno)">
                <input
                  className={inputClass()}
                  value={form.apellido_materno}
                  onChange={(e) => set('apellido_materno', e.target.value)}
                  placeholder="Ej: Cruz"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 md:grid-cols-4">
              <div className="md:col-span-2">
                <Field label="Plantel CCT de Asignación">
                  <select className={inputClass()} value={form.escuela_cct} onChange={(e) => setEscuela(e.target.value)}>
                    {ESCUELAS.map((esc) => (
                      <option key={esc.cct} value={esc.cct}>
                        {esc.cct} - {esc.nombre}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Grado">
                <select className={inputClass()} value={form.grado} onChange={(e) => set('grado', e.target.value)}>
                  {GRADOS.map((g) => (
                    <option key={g} value={g}>
                      {g}°
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Grupo" required error={fieldErrors.grupo}>
                <input
                  className={`${inputClass(fieldErrors.grupo)} text-center uppercase`}
                  maxLength={2}
                  value={form.grupo}
                  onChange={(e) => set('grupo', e.target.value.toUpperCase())}
                  placeholder="A"
                />
              </Field>
            </div>

            <Field label="Nombre Completo del Padre, Madre o Tutor Legal" required error={fieldErrors.tutor_nombre}>
              <input
                className={inputClass(fieldErrors.tutor_nombre)}
                value={form.tutor_nombre}
                onChange={(e) => set('tutor_nombre', e.target.value)}
                placeholder="Ej: María Elena Cruz Segundo"
              />
            </Field>

            <div className="flex items-start gap-space-sm rounded-lg bg-warm-sand/20 p-space-md">
              <span className="material-symbols-outlined mt-0.5 text-[20px] text-tertiary">policy</span>
              <p className="font-label-sm text-label-sm leading-normal text-on-surface">
                Al registrar al beneficiario se genera automáticamente la asignación de porción nutricional diaria
                bajo las Reglas de Operación 2026 del DIF Municipal San Felipe del Progreso.
              </p>
            </div>

            <div className="border-t border-border-subtle pt-space-md">
              <span className="font-label-sm text-label-sm font-bold uppercase tracking-wider text-primary-container">
                Contacto y Domicilio
              </span>
              <div className="mt-space-sm grid grid-cols-1 gap-space-md sm:grid-cols-2">
                <Field label="Teléfono de Contacto" error={fieldErrors.telefono}>
                  <input
                    className={inputClass(fieldErrors.telefono)}
                    maxLength={10}
                    value={form.telefono}
                    onChange={(e) => set('telefono', e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="7121234567"
                  />
                </Field>
                <Field label="Municipio">
                  <input
                    className={inputClass()}
                    value={form.municipio}
                    onChange={(e) => set('municipio', e.target.value)}
                    placeholder="San Felipe del Progreso"
                  />
                </Field>
                <Field label="Fecha de Nacimiento">
                  <input
                    type="date"
                    className={inputClass()}
                    value={form.fecha_nacimiento}
                    onChange={(e) => set('fecha_nacimiento', e.target.value)}
                  />
                </Field>
                <Field label="Género">
                  <select className={inputClass()} value={form.genero} onChange={(e) => set('genero', e.target.value)}>
                    <option value="">Seleccionar...</option>
                    <option value="Masculino">Masculino</option>
                    <option value="Femenino">Femenino</option>
                    <option value="Otro">Otro</option>
                  </select>
                </Field>
              </div>
              <div className="mt-space-md">
                <Field label="Dirección">
                  <input
                    className={inputClass()}
                    value={form.direccion}
                    onChange={(e) => set('direccion', e.target.value)}
                    placeholder="Calle, número, colonia"
                  />
                </Field>
              </div>
              <div className="mt-space-md">
                <Field label="Notas">
                  <textarea
                    className={`${inputClass()} h-20 resize-none`}
                    value={form.notas}
                    onChange={(e) => set('notas', e.target.value)}
                    placeholder="Observaciones relevantes..."
                  />
                </Field>
              </div>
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

function DetailModal({ row, casos, loading, onClose, onEdit }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="my-auto w-full max-w-xl overflow-hidden rounded-xl bg-pure-white shadow-2xl">
        <div className="flex items-center justify-between bg-primary-container p-space-md text-on-primary">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">badge</span>
            <h3 className="font-headline-sm text-headline-sm text-on-primary">Ficha Técnica de Beneficiario</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-pure-white hover:text-warm-sand">
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        <div className="flex flex-col gap-space-md p-space-lg">
          <div className="flex items-center gap-space-md rounded bg-surface-container-low p-space-sm">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-fixed font-headline-sm text-headline-sm text-primary-container">
              {initialsOf(row.nombre, row.apellido_paterno)}
            </div>
            <div className="flex flex-col">
              <h4 className="font-headline-sm text-headline-sm text-on-surface">{fullName(row)}</h4>
              <span className="font-data-mono-sm text-data-mono-sm text-primary">{row.curp || 'Sin CURP registrada'}</span>
            </div>
            <div className="ml-auto">
              {row.activo ? (
                <span className="rounded bg-secondary px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-pure-white">
                  Activo
                </span>
              ) : (
                <span className="rounded bg-surface-container-high px-2.5 py-0.5 font-label-sm text-label-sm font-semibold text-on-surface-variant">
                  Inactivo
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-space-md">
            <InfoBlock label="Escuela" value={row.escuela_nombre} sub={row.escuela_cct} />
            <InfoBlock label="Grado y Grupo" value={row.grado ? `${row.grado}° - Grupo ${row.grupo || '—'}` : '—'} />
            <InfoBlock label="Tutor Legal" value={row.tutor_nombre} />
            <InfoBlock label="Teléfono" value={row.telefono} />
            <InfoBlock label="Municipio" value={row.municipio} />
            <InfoBlock label="Fecha de Nacimiento" value={row.fecha_nacimiento} />
          </div>

          {row.direccion && (
            <div className="rounded border-l-4 border-primary-container bg-surface-container-low p-space-sm">
              <span className="font-label-sm text-label-sm font-bold uppercase text-primary-container">Dirección</span>
              <p className="mt-0.5 font-body-sm text-body-sm text-on-surface">{row.direccion}</p>
            </div>
          )}

          {row.notas && (
            <div className="rounded border-l-4 border-warm-sand bg-surface-container-low p-space-sm">
              <span className="font-label-sm text-label-sm font-bold uppercase text-tertiary">Notas</span>
              <p className="mt-0.5 font-body-sm text-body-sm text-on-surface">{row.notas}</p>
            </div>
          )}

          <div className="rounded border border-border-subtle p-space-sm">
            <span className="font-label-sm text-label-sm font-bold uppercase text-on-surface-variant">
              Casos Asociados
            </span>
            {loading ? (
              <p className="mt-1 flex items-center gap-2 font-body-sm text-body-sm text-on-surface-variant">
                <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>{' '}
                Cargando...
              </p>
            ) : casos.length === 0 ? (
              <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">Sin casos registrados.</p>
            ) : (
              <p className="mt-1 font-body-sm text-body-sm text-on-surface">
                {casos.length} caso{casos.length === 1 ? '' : 's'} registrado{casos.length === 1 ? '' : 's'}.
              </p>
            )}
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
          <button
            type="button"
            onClick={onEdit}
            className="h-9 rounded bg-primary-container px-space-md font-label-md text-label-md text-on-primary transition-colors hover:bg-deep-wine-dark"
          >
            Editar
          </button>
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
