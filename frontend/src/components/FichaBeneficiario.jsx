import { useEffect, useMemo, useState } from 'react';
import { GRADOS } from '../utils/catalogos.js';

// Ficha completa del beneficiario (mismos campos que el Formato de Pre-registro y
// Registro / COLUMNAS_FICHA del backend): CURP, datos del alumno, domicilio, CCT,
// grado, grupo, peso, talla y datos completos del tutor. El turno, el nivel y la
// ruta se muestran del catálogo de Escuelas según el CCT elegido.
// La usan el modal de Beneficiarios y las páginas /beneficiarios/nuevo y
// /beneficiarios/:id/editar; guardan con POST /beneficiarios/registro-manual (alta)
// y PUT /beneficiarios/:id/ficha (edición), que validan todo en el servidor.

// escuela_nombre no se captura: el servidor lo toma del catálogo de escuelas.
export const EMPTY_FORM = {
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
export function curpValida(curp) {
  if (!/^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{5}[A-Z\d]\d$/.test(curp)) return false;
  let suma = 0;
  for (let i = 0; i < 17; i += 1) suma += DIC_CURP.indexOf(curp[i]) * (18 - i);
  return (10 - (suma % 10)) % 10 === Number(curp[17]);
}

// Error del backend "campo: mensaje" -> { campo: mensaje }
export function erroresPorCampo(errores = []) {
  return Object.fromEntries(
    errores.map((e) => {
      const i = e.indexOf(':');
      return i > 0 ? [e.slice(0, i).trim(), e.slice(i + 1).trim()] : ['_general', e];
    })
  );
}

export function FichaBeneficiario({ mode, initial, escuelas, onCancel, onSave, onDone }) {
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

  // Con advertencias del cruce con el padrón el modal queda abierto para leerlas.
  useEffect(() => {
    if (!success || resultado?.advertencias?.length) return undefined;
    const t = setTimeout(() => onDone(resultado), 1400);
    return () => clearTimeout(t);
  }, [success, resultado, onDone]);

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

  const plantel = escuelaPorCct.get(form.escuela_cct);

  return (
    <>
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
                  onClick={() => onDone(resultado)}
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
                    placeholder="EJ: XEXX010101HDFXXX09"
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
              {plantel && (
                <p className="mt-space-sm flex flex-wrap gap-x-space-md gap-y-1 rounded bg-surface-container-low px-space-sm py-space-xs font-body-sm text-body-sm text-on-surface-variant">
                  <span>
                    Turno: <strong className="text-on-surface">{plantel.turno || 'Sin turno'}</strong>
                  </span>
                  <span>
                    Nivel: <strong className="text-on-surface">{plantel.nivel || '—'}</strong>
                  </span>
                  <span>
                    Localidad: <strong className="text-on-surface">{plantel.localidad || '—'}</strong>
                  </span>
                  <span>
                    Ruta: <strong className="text-on-surface">{plantel.ruta || 'Sin asignar'}</strong>
                  </span>
                  <span className="text-[11px]">(datos del catálogo de Escuelas; el turno y la ruta se editan en el plantel)</span>
                </p>
              )}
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
                    placeholder="XEXX010101MDFXXX05"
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
                onClick={onCancel}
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
    </>
  );
}

/** Ficha dentro de un modal (pantalla de Beneficiarios). */
export function BeneficiaryModal({ mode, initial, escuelas, onClose, onSave }) {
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
            aria-label="Cerrar"
            className="cursor-pointer rounded p-1 text-pure-white transition-colors hover:text-warm-sand"
          >
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>
        <FichaBeneficiario mode={mode} initial={initial} escuelas={escuelas} onCancel={onClose} onSave={onSave} onDone={onClose} />
      </div>
    </div>
  );
}

export function Seccion({ titulo, icono, children }) {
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

export function Field({ label, required, error, children }) {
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

export function inputClass(error) {
  return `h-[42px] w-full rounded px-space-sm font-body-md text-body-md text-on-surface shadow-inner outline-none transition focus:ring-2 ${
    error ? 'bg-error-container/40 focus:ring-status-danger' : 'bg-surface-container-low focus:ring-primary'
  }`;
}
