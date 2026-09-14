import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import {
  IconCheckCircle,
  IconClose,
  IconEye,
  IconFilterOff,
  IconPencil,
  IconPersonOff,
  IconSearch,
  IconSpinner,
  IconTrash,
  IconUserPlus,
  IconUsers,
} from '../components/icons.jsx';

const EMPTY_FORM = {
  nombre: '',
  apellido_paterno: '',
  apellido_materno: '',
  curp: '',
  fecha_nacimiento: '',
  genero: '',
  telefono: '',
  direccion: '',
  municipio: '',
  estado_civil: '',
  nivel_socioeconomico: '',
  notas: '',
};

function initialsOf(nombre, apPaterno) {
  return `${nombre?.[0] || ''}${apPaterno?.[0] || ''}`.toUpperCase();
}

function fullName(b) {
  return [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
}

export default function Beneficiarios() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);

  const [modalMode, setModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingRow, setEditingRow] = useState(null);
  const [viewingRow, setViewingRow] = useState(null);
  const [viewingCasos, setViewingCasos] = useState([]);
  const [viewLoading, setViewLoading] = useState(false);

  const debounceRef = useRef(null);

  const load = useCallback(async (query = '') => {
    setLoading(true);
    setError('');
    try {
      const { data } = await client.get('/beneficiarios', { params: query ? { q: query } : {} });
      setRows(data);
    } catch {
      setError('No se pudo cargar la lista de beneficiarios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Open the create modal directly when arriving from the Dashboard shortcut (?nuevo=1)
  useEffect(() => {
    if (searchParams.get('nuevo') === '1') {
      setModalMode('create');
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSearchChange(value) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => load(value), 350);
  }

  function clearSearch() {
    setQ('');
    if (debounceRef.current) clearTimeout(debounceRef.current);
    load('');
  }

  function showToast(type, message) {
    setToast({ type, message });
    setTimeout(() => setToast(null), 3500);
  }

  async function handleDelete(row) {
    if (!window.confirm(`¿Confirma dar de baja a ${fullName(row)}? Esta acción lo retirará del padrón activo.`)) {
      return;
    }
    try {
      await client.delete(`/beneficiarios/${row.id}`);
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      showToast('success', `${fullName(row)} fue dado de baja correctamente.`);
    } catch {
      showToast('error', 'No se pudo dar de baja al beneficiario.');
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
      // Keep the row data we already have; just skip casos.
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
      const { data } = await client.put(`/beneficiarios/${editingRow.id}`, formValues);
      setRows((prev) => prev.map((r) => (r.id === data.id ? data : r)));
      showToast('success', `${fullName(data)} fue actualizado correctamente.`);
    } else {
      const { data } = await client.post('/beneficiarios', formValues);
      setRows((prev) => [data, ...prev]);
      showToast('success', `${fullName(data)} fue registrado correctamente.`);
    }
    // The modal shows its own success state briefly, then calls onClose itself.
  }

  const totalActivos = rows.length;
  const municipiosCubiertos = useMemo(
    () => new Set(rows.map((r) => r.municipio).filter(Boolean)).size,
    [rows]
  );
  const conCurp = rows.filter((r) => r.curp).length;

  return (
    <AppLayout title="Gestión de Beneficiarios" subtitle="Padrón institucional DIF">
      {toast && (
        <div
          className={`fixed right-6 top-20 z-[60] flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium shadow-lg ${
            toast.type === 'success' ? 'bg-success text-white' : 'bg-danger text-white'
          }`}
        >
          {toast.type === 'success' ? <IconCheckCircle className="h-5 w-5" /> : <IconClose className="h-5 w-5" />}
          {toast.message}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-primary sm:text-3xl">Gestión de Beneficiarios</h1>
          <div className="flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary-active shadow-sm">
            <IconUsers className="h-4 w-4" />
            <span>Total: {totalActivos.toLocaleString('es-MX')}</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-sm text-slate-500">
          <IconCheckCircle className="h-4 w-4 text-success" />
          <span>Padrón activo del sistema</span>
        </div>
      </div>

      {/* Quick stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <QuickStat label="Activos Totales" value={totalActivos} accent="text-primary" icon={<IconUsers className="h-5 w-5" />} />
        <QuickStat label="Con CURP Registrada" value={conCurp} accent="text-success-hover" icon={<IconCheckCircle className="h-5 w-5" />} />
        <QuickStat label="Municipios Cubiertos" value={municipiosCubiertos} accent="text-primary-active" icon={<IconUsers className="h-5 w-5" />} />
        <QuickStat label="Resultados Visibles" value={rows.length} accent="text-slate-700" icon={<IconSearch className="h-5 w-5" />} />
      </div>

      {/* Table card */}
      <section className="flex flex-col overflow-hidden rounded-xl bg-white shadow-card">
        {/* Toolbar */}
        <div className="flex flex-col items-stretch justify-between gap-3 p-4 md:flex-row md:items-center">
          <div className="relative max-w-lg flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
              <IconSearch className="h-5 w-5" />
            </span>
            <input
              type="text"
              value={q}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Buscar por CURP, nombre o apellido..."
              className="h-10 w-full rounded bg-slate-100 pl-10 pr-9 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {q && (
              <button
                type="button"
                onClick={clearSearch}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <IconClose className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 self-end md:self-auto">
            {q && (
              <button
                type="button"
                onClick={clearSearch}
                className="flex h-10 items-center gap-1.5 rounded bg-slate-100 px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-200"
              >
                <IconFilterOff className="h-4 w-4" />
                <span>Limpiar</span>
              </button>
            )}
            <button
              type="button"
              onClick={openCreate}
              className="flex h-10 items-center gap-2 rounded bg-primary px-4 text-sm font-semibold text-white shadow-sm transition-all hover:bg-primary-hover active:scale-[0.98]"
            >
              <IconUserPlus className="h-5 w-5" />
              <span>Nuevo Beneficiario</span>
            </button>
          </div>
        </div>

        {/* Feedback bar */}
        <div className="flex items-center justify-between bg-slate-50 px-4 py-1.5 text-sm text-slate-500">
          <span>{q ? `Buscando: "${q}"` : 'Mostrando padrón completo'}</span>
          <span>
            Resultados: <strong className="font-bold text-slate-900">{rows.length}</strong>
          </span>
        </div>

        {error && (
          <div className="m-4 rounded-lg border border-danger/20 bg-danger-light px-4 py-3 text-sm font-medium text-danger-hover">
            {error}
          </div>
        )}

        {/* Table */}
        <div className="w-full overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-primary text-white">
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">CURP</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Nombre</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Municipio</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Teléfono</th>
                <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider">Acciones</th>
              </tr>
            </thead>
            <tbody className="text-sm">
              {loading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    <span className="inline-flex items-center gap-2">
                      <IconSpinner className="h-4 w-4" /> Cargando beneficiarios...
                    </span>
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-12">
                    <div className="flex flex-col items-center gap-2 text-center text-slate-400">
                      <IconPersonOff className="h-10 w-10" />
                      <p className="font-semibold text-slate-600">No se encontraron beneficiarios</p>
                      <p className="max-w-sm text-sm">
                        Intenta ajustar el término de búsqueda o registra un nuevo beneficiario.
                      </p>
                    </div>
                  </td>
                </tr>
              )}
              {!loading &&
                rows.map((b, i) => (
                  <tr key={b.id} className={`${i % 2 === 0 ? 'bg-white' : 'bg-slate-50'} transition-colors hover:bg-primary-light`}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-primary">{b.curp || '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                          {initialsOf(b.nombre, b.apellido_paterno)}
                        </div>
                        <span className="font-medium text-slate-900">{fullName(b)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{b.municipio || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-600">{b.telefono || '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openView(b)}
                          title="Ver expediente"
                          className="rounded p-1.5 text-primary transition-colors hover:bg-primary/10"
                        >
                          <IconEye className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(b)}
                          title="Editar beneficiario"
                          className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
                        >
                          <IconPencil className="h-5 w-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(b)}
                          title="Dar de baja"
                          className="rounded p-1.5 text-danger transition-colors hover:bg-danger-light"
                        >
                          <IconTrash className="h-5 w-5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between bg-slate-50 px-4 py-3 text-sm text-slate-500">
          <span>
            Mostrando <strong className="font-bold text-slate-900">{rows.length}</strong> registro
            {rows.length === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {modalMode && (
        <BeneficiarioModal
          mode={modalMode}
          initial={editingRow}
          onClose={closeModal}
          onSave={handleSave}
        />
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

function QuickStat({ label, value, accent, icon }) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-white p-4 shadow-card">
      <div className="flex flex-col">
        <span className="text-xs font-semibold uppercase text-slate-500">{label}</span>
        <span className={`text-2xl font-bold ${accent}`}>{value.toLocaleString('es-MX')}</span>
      </div>
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-50 text-slate-500">{icon}</div>
    </div>
  );
}

const GENERO_OPTIONS = ['Masculino', 'Femenino', 'Otro'];
const ESTADO_CIVIL_OPTIONS = ['Soltero(a)', 'Casado(a)', 'Unión libre', 'Divorciado(a)', 'Viudo(a)'];
const NIVEL_OPTIONS = ['Bajo', 'Medio-bajo', 'Medio', 'Medio-alto', 'Alto'];

function BeneficiarioModal({ mode, initial, onClose, onSave }) {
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
    const timer = setTimeout(onClose, 1400);
    return () => clearTimeout(timer);
  }, [success, onClose]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  function validate() {
    const errs = {};
    if (!form.nombre.trim()) errs.nombre = 'El nombre es obligatorio';
    if (!form.apellido_paterno.trim()) errs.apellido_paterno = 'El apellido paterno es obligatorio';
    if (form.curp && form.curp.trim().length !== 18) {
      errs.curp = 'La CURP debe tener 18 caracteres';
    }
    if (form.telefono && !/^\d{7,10}$/.test(form.telefono.trim())) {
      errs.telefono = 'Ingrese solo dígitos (7 a 10)';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    if (!validate()) return;

    setSaving(true);
    try {
      const payload = { ...form, curp: form.curp ? form.curp.trim().toUpperCase() : null };
      await onSave(payload);
      setSuccess(true);
    } catch (err) {
      setFormError(err.response?.data?.error || 'No se pudo guardar el beneficiario. Intente nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="my-auto w-full max-w-2xl rounded-xl bg-white shadow-xl">
        <div className="h-1.5 w-full rounded-t-xl bg-primary" />
        <div className="flex items-start justify-between px-6 pb-2 pt-5">
          <div>
            <div className="mb-0.5 flex items-center gap-1.5 text-primary">
              <IconUserPlus className="h-5 w-5" />
              <span className="text-xs font-bold uppercase tracking-wider">Padrón DIF</span>
            </div>
            <h2 className="text-xl font-bold leading-tight text-slate-900">
              {mode === 'edit' ? 'Editar Beneficiario' : 'Registrar Nuevo Beneficiario'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              {mode === 'edit' ? 'Actualice los datos del beneficiario' : 'Ingrese la información para el padrón'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <IconClose className="h-5 w-5" />
          </button>
        </div>

        <div className="mx-6 my-2 flex items-center gap-2 rounded bg-slate-50 px-3 py-2 text-sm text-slate-600">
          <span>
            Los campos marcados con <span className="font-bold text-danger">*</span> son obligatorios.
          </span>
        </div>

        {formError && (
          <div className="mx-6 mb-2 rounded-lg border border-danger/20 bg-danger-light px-3.5 py-2.5 text-sm font-medium text-danger-hover">
            {formError}
          </div>
        )}

        {success ? (
          <div className="mx-6 mb-4 flex items-center gap-2 rounded bg-success-light px-3.5 py-2.5 text-sm font-semibold text-success-hover">
            <IconCheckCircle className="h-5 w-5" />
            {mode === 'edit' ? 'Beneficiario actualizado correctamente.' : 'Beneficiario registrado correctamente.'}
          </div>
        ) : (
          <form className="flex flex-col gap-4 px-6 py-4" onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              {/* Left column */}
              <div className="flex flex-col gap-3">
                <SectionLabel text="Datos Personales" />
                <Field label="Nombre(s)" required error={fieldErrors.nombre}>
                  <input
                    className={inputClass(fieldErrors.nombre)}
                    value={form.nombre}
                    onChange={(e) => set('nombre', e.target.value)}
                    placeholder="Juan"
                  />
                </Field>
                <Field label="Apellido Paterno" required error={fieldErrors.apellido_paterno}>
                  <input
                    className={inputClass(fieldErrors.apellido_paterno)}
                    value={form.apellido_paterno}
                    onChange={(e) => set('apellido_paterno', e.target.value)}
                    placeholder="García"
                  />
                </Field>
                <Field label="Apellido Materno">
                  <input
                    className={inputClass()}
                    value={form.apellido_materno || ''}
                    onChange={(e) => set('apellido_materno', e.target.value)}
                    placeholder="López"
                  />
                </Field>
                <Field label="CURP" error={fieldErrors.curp} hint="18 caracteres alfanuméricos">
                  <input
                    className={`${inputClass(fieldErrors.curp)} font-mono uppercase`}
                    value={form.curp || ''}
                    maxLength={18}
                    onChange={(e) => set('curp', e.target.value.toUpperCase())}
                    placeholder="GALJ850304HDFRPN01"
                  />
                </Field>
                <Field label="Fecha de Nacimiento">
                  <input
                    type="date"
                    className={inputClass()}
                    value={form.fecha_nacimiento || ''}
                    onChange={(e) => set('fecha_nacimiento', e.target.value)}
                  />
                </Field>
                <Field label="Género">
                  <select className={inputClass()} value={form.genero || ''} onChange={(e) => set('genero', e.target.value)}>
                    <option value="">Seleccionar...</option>
                    {GENERO_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              {/* Right column */}
              <div className="flex flex-col gap-3">
                <SectionLabel text="Contacto y Perfil Social" />
                <Field label="Teléfono" error={fieldErrors.telefono}>
                  <input
                    className={inputClass(fieldErrors.telefono)}
                    value={form.telefono || ''}
                    maxLength={10}
                    onChange={(e) => set('telefono', e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="7121234567"
                  />
                </Field>
                <Field label="Municipio">
                  <input
                    className={inputClass()}
                    value={form.municipio || ''}
                    onChange={(e) => set('municipio', e.target.value)}
                    placeholder="San Felipe del Progreso"
                  />
                </Field>
                <Field label="Dirección">
                  <input
                    className={inputClass()}
                    value={form.direccion || ''}
                    onChange={(e) => set('direccion', e.target.value)}
                    placeholder="Calle, número, colonia"
                  />
                </Field>
                <Field label="Estado Civil">
                  <select
                    className={inputClass()}
                    value={form.estado_civil || ''}
                    onChange={(e) => set('estado_civil', e.target.value)}
                  >
                    <option value="">Seleccionar...</option>
                    {ESTADO_CIVIL_OPTIONS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Nivel Socioeconómico">
                  <select
                    className={inputClass()}
                    value={form.nivel_socioeconomico || ''}
                    onChange={(e) => set('nivel_socioeconomico', e.target.value)}
                  >
                    <option value="">Seleccionar...</option>
                    {NIVEL_OPTIONS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </div>

            <Field label="Notas">
              <textarea
                className={`${inputClass()} h-20 resize-none`}
                value={form.notas || ''}
                onChange={(e) => set('notas', e.target.value)}
                placeholder="Observaciones relevantes sobre el beneficiario..."
              />
            </Field>

            <div className="mt-1 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded bg-slate-100 px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-200"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex h-10 items-center gap-2 rounded bg-primary px-5 text-sm font-semibold text-white shadow-md transition-all hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-70"
              >
                {saving ? (
                  <>
                    <IconSpinner className="h-4 w-4" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <span>{mode === 'edit' ? 'Guardar Cambios' : 'Guardar Beneficiario'}</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function SectionLabel({ text }) {
  return <span className="pb-0.5 text-xs font-bold uppercase tracking-wider text-primary">{text}</span>;
}

function Field({ label, required, error, hint, children }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-xs font-semibold text-slate-600">
        {label} {required && <span className="font-bold text-danger">*</span>}
      </span>
      {children}
      {error ? (
        <span className="text-[11px] font-medium text-danger">{error}</span>
      ) : (
        hint && <span className="text-[11px] text-slate-400">{hint}</span>
      )}
    </label>
  );
}

function inputClass(error) {
  return `h-[38px] w-full rounded border px-3 text-sm text-slate-900 shadow-sm outline-none transition focus:ring-2 ${
    error
      ? 'border-danger bg-danger-light/40 focus:border-danger focus:ring-danger/30'
      : 'border-slate-300 bg-white focus:border-primary focus:ring-primary/25'
  }`;
}

function DetailModal({ row, casos, loading, onClose, onEdit }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="my-auto w-full max-w-xl overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between bg-primary p-4 text-white">
          <div className="flex items-center gap-2">
            <IconUsers className="h-5 w-5" />
            <h3 className="text-lg font-semibold">Ficha del Beneficiario</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-white/80 hover:bg-white/10 hover:text-white">
            <IconClose className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-center gap-3 rounded bg-slate-50 p-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
              {initialsOf(row.nombre, row.apellido_paterno)}
            </div>
            <div className="flex flex-col">
              <h4 className="text-lg font-semibold text-slate-900">{fullName(row)}</h4>
              <span className="font-mono text-sm text-primary">{row.curp || 'Sin CURP registrada'}</span>
            </div>
            <span className="ml-auto rounded-full bg-success-light px-2.5 py-0.5 text-xs font-bold text-success-hover">
              Activo
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <InfoBlock label="Municipio" value={row.municipio} />
            <InfoBlock label="Teléfono" value={row.telefono} />
            <InfoBlock label="Fecha de Nacimiento" value={row.fecha_nacimiento} />
            <InfoBlock label="Género" value={row.genero} />
            <InfoBlock label="Estado Civil" value={row.estado_civil} />
            <InfoBlock label="Nivel Socioeconómico" value={row.nivel_socioeconomico} />
          </div>

          {row.direccion && (
            <div className="rounded border-l-4 border-primary bg-slate-50 p-3">
              <span className="text-xs font-bold uppercase text-primary">Dirección</span>
              <p className="mt-0.5 text-sm text-slate-700">{row.direccion}</p>
            </div>
          )}

          {row.notas && (
            <div className="rounded border-l-4 border-warning bg-slate-50 p-3">
              <span className="text-xs font-bold uppercase text-orange-600">Notas</span>
              <p className="mt-0.5 text-sm text-slate-700">{row.notas}</p>
            </div>
          )}

          <div className="rounded border border-slate-200 p-3">
            <span className="text-xs font-bold uppercase text-slate-500">Casos Asociados</span>
            {loading ? (
              <p className="mt-1 flex items-center gap-2 text-sm text-slate-400">
                <IconSpinner className="h-4 w-4" /> Cargando...
              </p>
            ) : casos.length === 0 ? (
              <p className="mt-1 text-sm text-slate-400">Sin casos registrados para este beneficiario.</p>
            ) : (
              <p className="mt-1 text-sm text-slate-700">
                {casos.length} caso{casos.length === 1 ? '' : 's'} registrado{casos.length === 1 ? '' : 's'}.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 bg-slate-50 p-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded bg-slate-100 px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-200"
          >
            Cerrar
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="h-9 rounded bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            Editar
          </button>
        </div>
      </div>
    </div>
  );
}

function InfoBlock({ label, value }) {
  return (
    <div className="flex flex-col rounded bg-slate-50 p-2.5">
      <span className="text-[11px] font-semibold uppercase text-slate-500">{label}</span>
      <span className="text-sm font-semibold text-slate-800">{value || '—'}</span>
    </div>
  );
}
