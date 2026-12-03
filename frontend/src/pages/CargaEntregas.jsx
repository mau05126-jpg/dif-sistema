import { useCallback, useEffect, useRef, useState } from 'react';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';

// Carga de entregas sucesivas del padrón DIFEM (8.ª, 9.ª, 10.ª…), solo Administrador.
// Flujo en dos pasos: "Cargar entrega" sube el Excel y el servidor devuelve una vista
// previa SIN escribir nada; el Administrador revisa y confirma con "Aplicar entrega".
// Las reglas de protección viven en backend/src/services/cargaEntrega.js.

const ETIQUETA_CAMPO = {
  nombre: 'Nombre',
  apellido_paterno: 'Primer apellido',
  apellido_materno: 'Segundo apellido',
  fecha_nacimiento: 'Fecha de nacimiento',
  genero: 'Género',
  municipio: 'Municipio',
  direccion: 'Domicilio',
  escuela_cct: 'C.C.T',
  escuela_nombre: 'Nombre de la escuela',
  grado: 'Grado',
  grupo: 'Grupo',
  localidad: 'Localidad',
  nivel: 'Nivel',
  turno: 'Turno',
  sostenimiento: 'Sostenimiento',
  marginacion: 'Marginación',
  num_beneficiarios: 'No. beneficiarios',
  folio: 'Folio',
};

const PESTANAS = [
  { clave: 'nuevos', titulo: 'Nuevos', icono: 'person_add', tono: 'text-status-success' },
  { clave: 'actualizar', titulo: 'Cambios de padrón', icono: 'sync', tono: 'text-primary-container' },
  { clave: 'revision', titulo: 'Por revisar', icono: 'rule', tono: 'text-status-warning' },
  { clave: 'curpCorregida', titulo: 'CURP a revisar', icono: 'fingerprint', tono: 'text-status-warning' },
  { clave: 'ausentes', titulo: 'Ausentes', icono: 'person_off', tono: 'text-on-surface-variant' },
  { clave: 'bajas', titulo: 'En baja', icono: 'block', tono: 'text-on-surface-variant' },
  { clave: 'rechazados', titulo: 'Rechazados', icono: 'error', tono: 'text-error' },
  { clave: 'escuelas', titulo: 'Escuelas', icono: 'school', tono: 'text-primary-container' },
];

const fmt = (n) => Number(n || 0).toLocaleString('es-MX');
const etiqueta = (c) => ETIQUETA_CAMPO[c] || c;
const valor = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));

function mensajeError(err) {
  if (err.response?.status === 403) return 'Solo un Administrador puede cargar entregas del padrón.';
  return err.response?.data?.error || 'No se pudo comunicar con el servidor. Verifique la conexión.';
}

function Tarjeta({ titulo, valor: n, icono, tono, nota }) {
  return (
    <div className="flex flex-col gap-1 rounded bg-pure-white p-space-md shadow-sm">
      <div className="flex items-center justify-between">
        <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{titulo}</span>
        <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${tono}`}>{icono}</span>
      </div>
      <span className={`font-data-mono-lg text-data-mono-lg font-semibold ${tono}`}>{fmt(n)}</span>
      {nota && <span className="font-body-sm text-body-sm text-on-surface-variant">{nota}</span>}
    </div>
  );
}

function Tabla({ columnas, filas, total, vacio }) {
  if (!total) return <p className="p-space-md font-body-sm text-body-sm text-on-surface-variant">{vacio}</p>;
  return (
    <div className="overflow-x-auto">
      {total > filas.length && (
        <p className="px-space-md pt-space-sm font-body-sm text-body-sm text-on-surface-variant">
          Mostrando {fmt(filas.length)} de {fmt(total)}.
        </p>
      )}
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-border-subtle">
            {columnas.map((c) => (
              <th key={c.titulo} className="px-space-md py-space-sm font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i} className="border-b border-border-subtle/60 align-top">
              {columnas.map((c) => (
                <td key={c.titulo} className="px-space-md py-space-sm font-body-sm text-body-sm text-on-surface">
                  {c.render(f)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ListaCambios = ({ cambios }) => (
  <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
    {Object.entries(cambios).map(([c, { antes, despues }]) => (
      <li key={c}>
        <span className="font-semibold">{etiqueta(c)}:</span> {valor(antes)} → <span className="text-primary-container">{valor(despues)}</span>
      </li>
    ))}
  </ul>
);

function Detalle({ pestana, detalle }) {
  const d = detalle;
  switch (pestana) {
    case 'nuevos':
      return (
        <Tabla
          {...d.nuevos}
          vacio="No hay alumnos nuevos en esta entrega."
          columnas={[
            { titulo: 'Fila', render: (f) => f.fila },
            { titulo: 'Alumno', render: (f) => f.nombre },
            { titulo: 'CURP', render: (f) => <span className="font-data-mono-sm">{f.curp}</span> },
            { titulo: 'C.C.T', render: (f) => <span className="font-data-mono-sm">{f.escuela_cct}</span> },
            { titulo: 'Grado / grupo', render: (f) => `${valor(f.grado)}° ${valor(f.grupo)}` },
          ]}
        />
      );
    case 'actualizar':
      return (
        <Tabla
          {...d.actualizar}
          vacio="Ningún alumno cambia de plantel, grado o grupo, ni tiene datos vacíos que completar."
          columnas={[
            { titulo: 'Id', render: (f) => f.id },
            { titulo: 'Alumno', render: (f) => f.nombre },
            { titulo: 'Cambios que se aplicarán', render: (f) => <ListaCambios cambios={f.cambios} /> },
          ]}
        />
      );
    case 'revision':
      return (
        <Tabla
          {...d.revision}
          vacio="No hay diferencias con datos ya capturados o corregidos."
          columnas={[
            { titulo: 'Id', render: (f) => f.id },
            { titulo: 'Alumno', render: (f) => f.nombre },
            { titulo: 'Campo', render: (f) => etiqueta(f.campo) },
            { titulo: 'En el sistema (se conserva)', render: (f) => valor(f.actual) },
            { titulo: 'En el Excel', render: (f) => valor(f.excel) },
            { titulo: 'Motivo', render: (f) => f.motivo },
          ]}
        />
      );
    case 'curpCorregida':
      return (
        <Tabla
          {...d.curpCorregida}
          vacio="Ninguna CURP nueva coincide con otra salvo homoclave o dígito."
          columnas={[
            { titulo: 'Fila', render: (f) => f.fila },
            { titulo: 'Alumno en el Excel', render: (f) => f.nombre },
            { titulo: 'CURP', render: (f) => <span className="font-data-mono-sm">{f.curp}</span> },
            {
              titulo: 'Coincide con',
              render: (f) =>
                [...f.coincideCon.map((x) => `id ${x.id} · ${x.nombre}${x.activo ? '' : ' (baja)'}`), ...f.filasDelArchivo.map((x) => `fila ${x} del archivo`)].join(' | '),
            },
          ]}
        />
      );
    case 'ausentes':
      return (
        <Tabla
          {...d.ausentes}
          vacio="Todos los alumnos activos vienen en esta entrega."
          columnas={[
            { titulo: 'Id', render: (f) => f.id },
            { titulo: 'Alumno', render: (f) => f.nombre },
            { titulo: 'C.C.T', render: (f) => <span className="font-data-mono-sm">{valor(f.escuela_cct)}</span> },
            { titulo: 'Estado', render: (f) => f.estado_registro?.replace(/_/g, ' ') },
          ]}
        />
      );
    case 'bajas':
      return (
        <Tabla
          {...d.bajas}
          vacio="Ningún alumno dado de baja reaparece en esta entrega."
          columnas={[
            { titulo: 'Id', render: (f) => f.id },
            { titulo: 'Fila', render: (f) => f.fila },
            { titulo: 'Alumno', render: (f) => f.nombre },
            { titulo: 'C.C.T', render: (f) => <span className="font-data-mono-sm">{valor(f.escuela_cct)}</span> },
          ]}
        />
      );
    case 'rechazados':
      return (
        <Tabla
          {...d.rechazados}
          vacio="Todas las filas pasaron la validación."
          columnas={[
            { titulo: 'Hoja', render: (f) => f.hoja },
            { titulo: 'Fila', render: (f) => f.fila },
            { titulo: 'Motivo', render: (f) => f.motivo },
          ]}
        />
      );
    case 'escuelas':
      return (
        <div className="flex flex-col gap-space-md">
          <Tabla
            {...d.escuelasNuevas}
            vacio="No hay planteles nuevos."
            columnas={[
              { titulo: 'Nuevo C.C.T', render: (f) => <span className="font-data-mono-sm">{f.cct}</span> },
              { titulo: 'Escuela', render: (f) => f.nombre },
              { titulo: 'Localidad', render: (f) => valor(f.localidad) },
              { titulo: 'Nivel / turno', render: (f) => `${valor(f.nivel)} · ${valor(f.turno)}` },
            ]}
          />
          <Tabla
            {...d.escuelasActualizar}
            vacio="Ningún plantel existente cambia."
            columnas={[
              { titulo: 'C.C.T', render: (f) => <span className="font-data-mono-sm">{f.cct}</span> },
              { titulo: 'Escuela', render: (f) => f.nombre },
              { titulo: 'Cambios que se aplicarán', render: (f) => <ListaCambios cambios={f.cambios} /> },
            ]}
          />
          <Tabla
            {...d.revisionEscuelas}
            vacio="Sin diferencias con datos de planteles ya capturados."
            columnas={[
              { titulo: 'C.C.T', render: (f) => <span className="font-data-mono-sm">{f.cct}</span> },
              { titulo: 'Campo', render: (f) => etiqueta(f.campo) },
              { titulo: 'En el sistema (se conserva)', render: (f) => valor(f.actual) },
              { titulo: 'En el Excel', render: (f) => valor(f.excel) },
            ]}
          />
        </div>
      );
    default:
      return null;
  }
}

export default function CargaEntregas() {
  const inputRef = useRef(null);
  const [fase, setFase] = useState('inicio'); // inicio | analizando | vista | aplicando | aplicado
  const [plan, setPlan] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [pestana, setPestana] = useState('nuevos');
  const [confirmado, setConfirmado] = useState(false);
  const [error, setError] = useState('');
  const [cargas, setCargas] = useState([]);

  const cargarHistorial = useCallback(async () => {
    try {
      setCargas((await client.get('/admin/entregas')).data);
    } catch {
      setCargas([]);
    }
  }, []);
  useEffect(() => {
    cargarHistorial();
  }, [cargarHistorial]);

  async function analizar(archivo) {
    if (!archivo) return;
    setError('');
    setPlan(null);
    setResultado(null);
    setConfirmado(false);
    setFase('analizando');
    const fd = new FormData();
    fd.append('archivo', archivo);
    try {
      const { data } = await client.post('/admin/entregas/analisis', fd);
      setPlan(data);
      const conDatos = PESTANAS.find((p) => (p.clave === 'escuelas' ? data.resumen.escuelasNuevas + data.resumen.escuelasActualizar + data.resumen.revisionEscuelas : data.detalle[p.clave]?.total));
      setPestana(conDatos?.clave || 'nuevos');
      setFase('vista');
    } catch (err) {
      setError(mensajeError(err));
      setFase('inicio');
    }
  }

  async function aplicar() {
    setError('');
    setFase('aplicando');
    try {
      const { data } = await client.post(`/admin/entregas/analisis/${plan.id}/aplicar`);
      setResultado(data);
      setPlan(null);
      setFase('aplicado');
      cargarHistorial();
    } catch (err) {
      setError(mensajeError(err));
      setFase('vista');
    }
  }

  async function descartar() {
    if (plan) await client.delete(`/admin/entregas/analisis/${plan.id}`).catch(() => {});
    setPlan(null);
    setFase('inicio');
    setConfirmado(false);
  }

  const r = plan?.resumen;
  const porAplicar = r ? r.nuevos + r.actualizar + r.escuelasNuevas + r.escuelasActualizar : 0;
  const contador = (clave) =>
    !r ? 0 : clave === 'escuelas' ? r.escuelasNuevas + r.escuelasActualizar + r.revisionEscuelas : plan.detalle[clave]?.total || 0;

  return (
    <AppLayout>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-space-lg">
        {/* Encabezado */}
        <div className="flex flex-col gap-space-sm rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-space-xs">
            <span className="inline-flex w-fit items-center gap-1 rounded bg-primary-container/10 px-2 py-0.5 font-label-sm text-label-sm font-semibold uppercase tracking-wider text-primary-container">
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">lock</span>
              Administrador
            </span>
            <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary-container">Carga de Entregas del Padrón</h1>
            <p className="max-w-3xl font-body-md text-body-md text-on-surface-variant">
              Sube el libro <strong className="text-on-surface">Formatos de Entrega</strong> de cada nueva entrega del DIFEM. Primero verás
              una vista previa con lo que cambiaría; nada se guarda hasta que confirmes.
            </p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xlsm"
            className="hidden"
            onChange={(e) => {
              analizar(e.target.files[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={fase === 'analizando' || fase === 'aplicando'}
            className="flex h-11 shrink-0 items-center gap-2 rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm transition-[background-color,box-shadow] duration-200 hover:bg-deep-wine-dark hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${fase === 'analizando' ? 'motion-safe:animate-spin' : ''}`}>
              {fase === 'analizando' ? 'progress_activity' : 'upload_file'}
            </span>
            {fase === 'analizando' ? 'Analizando…' : 'Cargar entrega'}
          </button>
        </div>

        {/* Reglas de protección */}
        <div className="flex items-start gap-space-sm rounded border-0 border-l-4 border-solid border-status-warning bg-tertiary-fixed/30 p-space-md">
          <span aria-hidden="true" className="material-symbols-outlined mt-0.5 text-[20px] text-status-warning">shield_person</span>
          <div className="font-body-sm text-body-sm text-on-surface">
            <p className="m-0">
              <strong>Lo capturado en el sistema no se pierde.</strong> El Excel solo actualiza plantel, grado y grupo, y completa datos vacíos.
              Nunca sobrescribe nombre, fecha, género, municipio ni domicilio ya guardados (las diferencias quedan en "Por revisar"), no toca
              tutor, peso, talla, documentos ni estados, y <strong>no da de baja</strong> a los alumnos que no vengan en el archivo.
            </p>
            <p className="m-0 mt-1 text-on-surface-variant">
              El archivo contiene datos personales de menores: el servidor lo procesa en un temporal y lo elimina al terminar.
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-space-sm rounded border-0 border-l-4 border-solid border-error bg-error-container/40 p-space-md font-body-sm text-body-sm text-on-surface">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-error">error</span>
            {error}
          </div>
        )}

        {/* Resultado de la aplicación */}
        {fase === 'aplicado' && resultado && (
          <div className="flex flex-col gap-space-sm rounded border-0 border-l-4 border-solid border-status-success bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up">
            <h2 className="m-0 flex items-center gap-2 font-headline-sm text-headline-sm text-status-success">
              <span aria-hidden="true" className="material-symbols-outlined">task_alt</span>
              Entrega aplicada: {resultado.entrega}
            </h2>
            <p className="m-0 font-body-md text-body-md text-on-surface">
              {fmt(resultado.nuevos)} alumnos nuevos · {fmt(resultado.actualizados)} actualizados · {fmt(resultado.sinCambios)} sin cambios ·{' '}
              {fmt(resultado.escuelasNuevas)} planteles nuevos · {fmt(resultado.escuelasActualizadas)} planteles actualizados ·{' '}
              {fmt(resultado.estadosRecalculados)} estados de registro recalculados.
            </p>
            <p className="m-0 font-data-mono-sm text-data-mono-sm text-on-surface-variant">SHA-256 del archivo: {resultado.sha256}</p>
          </div>
        )}

        {/* Vista previa */}
        {plan && (
          <div className="flex flex-col gap-space-md motion-safe:animate-fade-up">
            <div className="flex flex-wrap items-baseline gap-x-space-md gap-y-1">
              <h2 className="m-0 font-headline-sm text-headline-sm text-on-surface">
                Vista previa {plan.entrega?.folio ? `· ${plan.entrega.folio}` : ''}
                {plan.entrega?.mes ? ` · ${plan.entrega.mes}` : ''}
              </h2>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {plan.archivo} · {fmt(r.filasLeidas)} filas de alumnos · {fmt(r.escuelasLeidas)} planteles · válida 30 min
              </span>
            </div>

            {plan.yaAplicado && (
              <div className="flex items-start gap-space-sm rounded border-0 border-l-4 border-solid border-status-warning bg-tertiary-fixed/30 p-space-md font-body-sm text-body-sm text-on-surface">
                <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-status-warning">history</span>
                Este mismo archivo (mismo SHA-256) ya se aplicó el {plan.yaAplicado.fecha?.slice(0, 16)} por {plan.yaAplicado.usuario || 'un administrador'}.
              </div>
            )}

            <div className="grid grid-cols-2 gap-space-md md:grid-cols-4">
              <Tarjeta titulo="Nuevos" valor={r.nuevos} icono="person_add" tono="text-status-success" nota="Se darán de alta en preregistro" />
              <Tarjeta titulo="Sin cambios" valor={r.sinCambios} icono="check_circle" tono="text-on-surface-variant" nota="No se tocan" />
              <Tarjeta titulo="Cambios de padrón" valor={r.actualizar} icono="sync" tono="text-primary-container" nota={`${fmt(r.cambiosPadron)} de plantel/grado/grupo · ${fmt(r.camposLlenados)} datos vacíos completados`} />
              <Tarjeta titulo="Por revisar" valor={r.revision} icono="rule" tono="text-status-warning" nota={`${fmt(r.alumnosEnRevision)} alumnos · no se sobrescriben`} />
              <Tarjeta titulo="Ausentes" valor={r.ausentes} icono="person_off" tono="text-on-surface-variant" nota="Activos que no vienen: siguen activos" />
              <Tarjeta titulo="CURP a revisar" valor={r.curpCorregida} icono="fingerprint" tono="text-status-warning" nota="Posible CURP corregida: no se dan de alta" />
              <Tarjeta titulo="En baja" valor={r.bajas} icono="block" tono="text-on-surface-variant" nota="Reaparecen: no se reactivan solos" />
              <Tarjeta titulo="Rechazados" valor={r.rechazados} icono="error" tono="text-error" nota="Filas con datos inválidos" />
            </div>

            <div className="rounded bg-pure-white shadow-sm">
              <div role="tablist" className="flex flex-wrap gap-1 border-b border-border-subtle px-space-sm pt-space-sm">
                {PESTANAS.map((p) => (
                  <button
                    key={p.clave}
                    type="button"
                    role="tab"
                    aria-selected={pestana === p.clave}
                    onClick={() => setPestana(p.clave)}
                    className={`flex items-center gap-1 rounded-t px-space-md py-space-sm font-label-md text-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                      pestana === p.clave ? 'border-b-2 border-primary-container font-semibold text-primary-container' : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    <span aria-hidden="true" className={`material-symbols-outlined text-[18px] ${p.tono}`}>{p.icono}</span>
                    {p.titulo}
                    <span className="rounded bg-surface-container-high px-1.5 font-data-mono-sm text-data-mono-sm">{fmt(contador(p.clave))}</span>
                  </button>
                ))}
              </div>
              <Detalle pestana={pestana} detalle={plan.detalle} />
            </div>

            {/* Confirmación */}
            <div className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm md:flex-row md:items-center md:justify-between">
              {porAplicar ? (
                <label className="flex items-start gap-space-sm font-body-md text-body-md text-on-surface">
                  <input type="checkbox" className="mt-1 h-4 w-4" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
                  <span>
                    Revisé la vista previa. Aplicar <strong>{fmt(r.nuevos)}</strong> altas, <strong>{fmt(r.actualizar)}</strong> actualizaciones de
                    alumnos y <strong>{fmt(r.escuelasNuevas + r.escuelasActualizar)}</strong> de planteles. Cada cambio queda en la Auditoría Forense.
                  </span>
                </label>
              ) : (
                <p className="m-0 font-body-md text-body-md text-on-surface-variant">
                  Esta entrega no trae nada que aplicar: el padrón del sistema ya está al día.
                </p>
              )}
              <div className="flex shrink-0 gap-space-sm">
                <button
                  type="button"
                  onClick={descartar}
                  disabled={fase === 'aplicando'}
                  className="flex h-11 items-center gap-2 rounded border border-border-strong bg-pure-white px-space-lg font-label-md text-label-md text-on-surface hover:bg-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container disabled:opacity-50"
                >
                  Descartar
                </button>
                {porAplicar > 0 && (
                  <button
                    type="button"
                    onClick={aplicar}
                    disabled={!confirmado || fase === 'aplicando'}
                    className="flex h-11 items-center gap-2 rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${fase === 'aplicando' ? 'motion-safe:animate-spin' : ''}`}>
                      {fase === 'aplicando' ? 'progress_activity' : 'database'}
                    </span>
                    {fase === 'aplicando' ? 'Aplicando…' : 'Aplicar entrega'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Historial */}
        <div className="flex flex-col rounded bg-pure-white shadow-sm">
          <h2 className="m-0 border-b border-border-subtle p-space-md font-headline-sm text-headline-sm text-on-surface">Historial de cargas</h2>
          <Tabla
            filas={cargas}
            total={cargas.length}
            vacio="Todavía no se ha aplicado ninguna carga desde esta pantalla."
            columnas={[
              { titulo: 'Fecha', render: (c) => <span className="font-data-mono-sm">{c.fecha?.slice(0, 16)}</span> },
              { titulo: 'Entrega', render: (c) => valor(c.entrega || (c.origen === 'carga_padron' ? 'Carga inicial del padrón' : null)) },
              { titulo: 'Archivo', render: (c) => valor(c.archivo) },
              { titulo: 'Usuario', render: (c) => valor(c.usuario) },
              { titulo: 'Nuevos', render: (c) => valor(c.nuevos) },
              { titulo: 'Actualizados', render: (c) => valor(c.actualizados) },
              { titulo: 'Por revisar', render: (c) => valor(c.revision) },
              { titulo: 'Ausentes', render: (c) => valor(c.ausentes) },
            ]}
          />
        </div>
      </div>
    </AppLayout>
  );
}
