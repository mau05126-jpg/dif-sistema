import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';

// Pantalla de carga del padrón desde el libro "Formatos de Entrega" (.xlsx/.xlsm).
// No aparece en el menú lateral; se entra escribiendo /admin/carga-padron.
// La protección real está en el backend (ENABLE_TEST_IMPORT + JWT + rol admin),
// esta vista además va dentro de <AdminRoute> en App.jsx.

const POLL_MS = 600;

const PASOS = [
  { fase: 'subiendo', label: 'Subiendo archivo' },
  { fase: 'leyendo', label: 'Leyendo hojas' },
  { fase: 'escuelas', label: 'Escuelas' },
  { fase: 'menores', label: 'Menores' },
  { fase: 'completado', label: 'Completado' },
];

function formatoTamano(bytes) {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

// Porcentaje global: la subida pesa 10 %, la lectura 5 %, escuelas 5 % y menores el 80 % restante.
function porcentaje(fase, subida, job) {
  if (fase === 'subiendo') return Math.round(subida * 10);
  if (!job || fase === 'leyendo') return 12;
  const { total, procesados } = job;
  if (fase === 'escuelas') return 15 + Math.round((procesados.escuelas / (total.escuelas || 1)) * 5);
  if (fase === 'menores') return 20 + Math.round((procesados.menores / (total.menores || 1)) * 80);
  if (fase === 'completado') return 100;
  return 0;
}

function mensajeError(err) {
  const status = err.response?.status;
  if (status === 404) return 'La carga del padrón está deshabilitada en el servidor. Active ENABLE_TEST_IMPORT=true en backend/.env y reinicie el backend.';
  if (status === 403) return 'Solo un Administrador puede cargar el padrón.';
  return err.response?.data?.error || 'No se pudo subir el archivo. Verifique la conexión con el servidor.';
}

export default function CargaPadron() {
  const [archivo, setArchivo] = useState(null);
  const [fase, setFase] = useState('inicio'); // inicio | subiendo | leyendo | escuelas | menores | completado | error
  const [subida, setSubida] = useState(0);
  const [jobId, setJobId] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const enCurso = ['subiendo', 'leyendo', 'escuelas', 'menores'].includes(fase);

  // Consulta el avance del proceso en el servidor hasta que termine.
  useEffect(() => {
    if (!jobId) return undefined;
    let activo = true;
    const timer = setInterval(async () => {
      try {
        const { data } = await client.get(`/admin/carga-padron/${jobId}`);
        if (!activo) return;
        setJob(data);
        setFase(data.fase);
        if (data.estado === 'error') setError(data.error);
        if (data.estado !== 'procesando') clearInterval(timer);
      } catch (err) {
        if (!activo) return;
        clearInterval(timer);
        setFase('error');
        setError(mensajeError(err));
      }
    }, POLL_MS);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [jobId]);

  function elegirArchivo(file) {
    if (!file) return;
    setArchivo(file);
    setError('');
    setFase('inicio');
    setJob(null);
    setJobId(null);
  }

  async function iniciar() {
    if (!archivo || enCurso) return;
    setError('');
    setJob(null);
    setSubida(0);
    setFase('subiendo');
    const fd = new FormData();
    fd.append('archivo', archivo);
    try {
      const { data } = await client.post('/admin/carga-padron', fd, {
        onUploadProgress: (e) => e.total && setSubida(e.loaded / e.total),
      });
      setFase('leyendo');
      setJobId(data.jobId);
    } catch (err) {
      // 409: ya había una carga corriendo; se sigue su avance en lugar de fallar.
      if (err.response?.status === 409 && err.response.data?.jobId) {
        setFase('leyendo');
        setJobId(err.response.data.jobId);
        return;
      }
      setFase('error');
      setError(mensajeError(err));
    }
  }

  const pct = porcentaje(fase, subida, job);
  const pasoActual = PASOS.findIndex((p) => p.fase === fase);

  return (
    <AppLayout>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-space-lg">
        {/* Encabezado */}
        <div className="flex flex-col gap-space-xs rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up">
          <span className="inline-flex w-fit items-center gap-1 rounded bg-primary-container/10 px-2 py-0.5 font-label-sm text-label-sm font-semibold uppercase tracking-wider text-primary-container">
            <span aria-hidden="true" className="material-symbols-outlined text-[14px]">lock</span>
            Acceso restringido · Administrador
          </span>
          <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary-container">Carga del Padrón desde Excel</h1>
          <p className="font-body-md text-body-md text-on-surface-variant">
            Importa las hojas <strong className="text-on-surface">Menores</strong> y{' '}
            <strong className="text-on-surface">Escuelas</strong> del libro de Formatos de Entrega. Volver a cargar el mismo
            archivo actualiza los registros existentes (por CURP y C.C.T) en lugar de duplicarlos.
          </p>
        </div>

        {/* Aviso de datos personales */}
        <div className="flex items-start gap-space-sm rounded border-0 border-l-4 border-solid border-status-warning bg-tertiary-fixed/30 p-space-md">
          <span aria-hidden="true" className="material-symbols-outlined mt-0.5 text-[20px] text-status-warning">shield_person</span>
          <p className="font-body-sm text-body-sm text-on-surface">
            El archivo contiene <strong>datos personales de menores</strong>. Úselo solo en el entorno local. El servidor procesa el
            archivo en un temporal y lo elimina al terminar; no se guarda una copia.
          </p>
        </div>

        {/* Selección y carga */}
        <div className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm">
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xlsm"
            className="hidden"
            onChange={(e) => {
              elegirArchivo(e.target.files[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={enCurso}
            className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border-strong bg-surface-container-low p-space-lg text-center transition-colors duration-200 hover:border-primary-container hover:bg-primary-fixed/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[36px] text-primary-container">upload_file</span>
            {archivo ? (
              <>
                <span className="font-label-md text-label-md font-semibold text-on-surface">{archivo.name}</span>
                <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                  {formatoTamano(archivo.size)} · clic para elegir otro archivo
                </span>
              </>
            ) : (
              <>
                <span className="font-label-md text-label-md font-semibold text-on-surface">Seleccionar libro de Excel</span>
                <span className="font-body-sm text-body-sm text-on-surface-variant">.xlsx o .xlsm · máximo 25 MB</span>
              </>
            )}
          </button>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={iniciar}
              disabled={!archivo || enCurso}
              className="flex h-11 items-center gap-2 rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm transition-[background-color,box-shadow] duration-200 hover:bg-deep-wine-dark hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${enCurso ? 'motion-safe:animate-spin' : ''}`}>
                {enCurso ? 'progress_activity' : 'database'}
              </span>
              {enCurso ? 'Cargando…' : 'Iniciar carga'}
            </button>
          </div>
        </div>

        {/* Progreso */}
        {fase !== 'inicio' && fase !== 'error' && (
          <div className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up">
            <div className="flex items-center justify-between">
              <h2 className="font-headline-sm text-headline-sm text-on-surface">Progreso de la carga</h2>
              <span className="font-data-mono-md text-data-mono-md font-semibold text-primary-container">{pct}%</span>
            </div>

            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label="Progreso de la carga del padrón"
              className="h-3 w-full overflow-hidden rounded-full bg-surface-container"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 ease-out ${
                  fase === 'completado' ? 'bg-status-success' : 'bg-gradient-to-r from-primary-container to-secondary'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>

            <ol className="grid grid-cols-5 gap-1">
              {PASOS.map((p, i) => {
                const hecho = i < pasoActual || fase === 'completado';
                const actual = i === pasoActual && fase !== 'completado';
                return (
                  <li
                    key={p.fase}
                    className={`flex flex-col items-center gap-1 text-center font-label-sm text-label-sm ${
                      hecho ? 'text-status-success' : actual ? 'font-semibold text-primary-container' : 'text-on-surface-variant'
                    }`}
                  >
                    <span aria-hidden="true" className={`material-symbols-outlined text-[18px] ${actual ? 'motion-safe:animate-pulse' : ''}`}>
                      {hecho ? 'check_circle' : actual ? 'radio_button_checked' : 'radio_button_unchecked'}
                    </span>
                    {p.label}
                  </li>
                );
              })}
            </ol>

            {job && fase !== 'leyendo' && (
              <p aria-live="polite" className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                Escuelas {job.procesados.escuelas.toLocaleString('es-MX')} / {job.total.escuelas.toLocaleString('es-MX')} ·
                Menores {job.procesados.menores.toLocaleString('es-MX')} / {job.total.menores.toLocaleString('es-MX')}
              </p>
            )}
          </div>
        )}

        {/* Error */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-danger bg-error-container px-space-md py-space-sm font-body-sm text-body-sm font-medium text-on-error-container"
          >
            <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[18px]">error</span>
            <span>{error}</span>
          </div>
        )}

        {/* Resultado */}
        {fase === 'completado' && job?.resultado && (
          <div role="status" className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up">
            <div className="flex items-center gap-2 text-status-success">
              <span aria-hidden="true" className="material-symbols-outlined text-[24px]">task_alt</span>
              <h2 className="font-headline-sm text-headline-sm">Carga completada</h2>
              <span className="ml-auto font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                {((job.fin - job.inicio) / 1000).toFixed(1)} s
              </span>
            </div>
            <div className="grid grid-cols-2 gap-space-sm md:grid-cols-4">
              <Resumen label="Escuelas" valor={job.resultado.escuelas} icon="school" />
              <Resumen label="Menores nuevos" valor={job.resultado.menoresNuevos} icon="person_add" />
              <Resumen label="Menores actualizados" valor={job.resultado.menoresActualizados} icon="sync" />
              <Resumen label="Filas omitidas" valor={job.omitidos.menores + job.omitidos.escuelas} icon="report" alerta />
            </div>
            {job.omitidos.filasMenores.length > 0 && (
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Filas de la hoja Menores omitidas por CURP incompleta o sin nombre:{' '}
                <span className="font-data-mono-sm text-data-mono-sm">{job.omitidos.filasMenores.join(', ')}</span>
                {job.omitidos.menores > job.omitidos.filasMenores.length && ' …'}
              </p>
            )}
            <Link
              to="/beneficiarios"
              className="flex w-fit items-center gap-1.5 rounded bg-primary-container px-space-md py-2 font-label-md text-label-md text-pure-white no-underline shadow-sm transition-colors duration-200 hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[18px]">groups</span>
              Ver padrón de beneficiarios
            </Link>
          </div>
        )}
      </div>
    </AppLayout>
  );
}

function Resumen({ label, valor, icon, alerta = false }) {
  return (
    <div className="flex flex-col gap-1 rounded bg-surface-container-low p-space-md">
      <span className={`flex items-center gap-1 font-label-sm text-label-sm uppercase ${alerta && valor > 0 ? 'text-status-warning' : 'text-on-surface-variant'}`}>
        <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{icon}</span>
        {label}
      </span>
      <span className="font-headline-md text-headline-md font-bold text-on-surface">{valor.toLocaleString('es-MX')}</span>
    </div>
  );
}
