import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import AppLayout from '../components/AppLayout.jsx';
import { cicloEscolarActual } from '../utils/cicloEscolar.js';
import { ESTADOS_REGISTRO, acumularEtapas } from '../components/EstadoRegistro.jsx';
import { isAdmin } from '../utils/roles.js';

// Color de la barra de cada etapa (mismo tono que su distintivo en EstadoRegistro.jsx).
const BARRA_ESTADO = {
  preregistro: 'bg-tertiary-fixed-dim',
  registro_completo: 'bg-secondary',
  documentacion_entregada: 'bg-status-success',
};

const ZONE_PALETTE = ['#8C1642', '#b51663', '#D9BFA0', '#eae7e7', '#634214', '#0D5E8A'];

// Actividad reciente: cada evento de la bitácora se muestra con un nombre legible.
const REFRESCO_MS = 60 * 1000;

const ETIQUETA_USUARIO = {
  alta_usuario: 'Cuenta creada',
  restablecer_contrasena: 'Contraseña restablecida',
  cambio_contrasena: 'Cambio de contraseña',
};

function describirMovimiento(e) {
  const porAccion = (mapa, porDefecto) => mapa[e.accion] || porDefecto;
  switch (e.tabla) {
    case 'reportes_emitidos':
      return e.origen === 'emision_reporte'
        ? { texto: 'Reporte oficial emitido', icono: 'description' }
        : { texto: 'Listado exportado', icono: 'download' };
    case 'documentos':
      return porAccion(
        { ALTA: { texto: e.origen === 'registro_pdf' ? 'Expediente por PDF' : 'Documento subido', icono: 'upload_file' },
          ELIMINACION: { texto: 'Documento eliminado', icono: 'delete' } },
        { texto: 'Documento', icono: 'draft' }
      );
    case 'beneficiarios':
      return porAccion(
        { ALTA: { texto: 'Alta de beneficiario', icono: 'person_add' },
          EDICION: { texto: 'Edición de ficha', icono: 'edit' },
          BAJA: { texto: 'Baja de beneficiario', icono: 'person_remove' },
          REACTIVACION: { texto: 'Beneficiario reactivado', icono: 'person_check' },
          CARGA: { texto: 'Carga de entregas', icono: 'upload' } },
        { texto: 'Beneficiario', icono: 'person' }
      );
    case 'escuelas':
      return porAccion(
        { ALTA: { texto: 'Alta de plantel', icono: 'add_business' },
          EDICION: { texto: 'Edición de plantel', icono: 'edit' },
          ELIMINACION: { texto: 'Plantel eliminado', icono: 'delete' } },
        { texto: 'Plantel', icono: 'school' }
      );
    case 'casos':
      return porAccion(
        { ALTA: { texto: 'Caso abierto', icono: 'assignment_add' },
          EDICION: { texto: 'Seguimiento de caso', icono: 'assignment' },
          ELIMINACION: { texto: 'Caso eliminado', icono: 'delete' } },
        { texto: 'Caso', icono: 'assignment' }
      );
    case 'notas_caso':
      return { texto: 'Nota de caso', icono: 'sticky_note_2' };
    case 'usuarios':
      return {
        texto: ETIQUETA_USUARIO[e.origen] || porAccion({ ALTA: 'Cuenta creada', BAJA: 'Cuenta desactivada', REACTIVACION: 'Cuenta reactivada' }, 'Cuenta editada'),
        icono: 'manage_accounts',
      };
    default:
      return { texto: e.tabla, icono: 'history' };
  }
}

// "2026-12-10 11:54:38.566" → "11:54" si es de hoy; "10/12 11:54" si no.
function horaMovimiento(fecha) {
  if (!fecha) return '—';
  const [dia, hora = ''] = String(fecha).split(' ');
  const hhmm = hora.slice(0, 5);
  const hoy = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const hoyIso = `${hoy.getFullYear()}-${p(hoy.getMonth() + 1)}-${p(hoy.getDate())}`;
  if (dia === hoyIso) return hhmm;
  const [, mes, d] = dia.split('-');
  return `${d}/${mes} ${hhmm}`;
}

function todayLabel() {
  return new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
}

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

export default function Dashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [actualizado, setActualizado] = useState(null);

  // Carga al abrir y se refresca cada minuto mientras la pestaña está visible, para
  // que la actividad reciente muestre lo que otros usuarios van registrando.
  useEffect(() => {
    let cancelled = false;
    const cargar = () => {
      if (document.visibilityState === 'hidden') return;
      client
        .get('/dashboard/stats')
        .then((res) => {
          if (cancelled) return;
          setStats(res.data);
          setActualizado(new Date());
          setError('');
        })
        .catch(() => {
          if (!cancelled) setError('No se pudieron cargar las estadísticas del sistema.');
        });
    };
    cargar();
    const intervalo = setInterval(cargar, REFRESCO_MS);
    document.addEventListener('visibilitychange', cargar);
    return () => {
      cancelled = true;
      clearInterval(intervalo);
      document.removeEventListener('visibilitychange', cargar);
    };
  }, []);

  const maxGrado = useMemo(() => Math.max(1, ...(stats?.porGrado || []).map((g) => g.n)), [stats]);

  const totalMunicipio = useMemo(
    () => (stats?.porMunicipio || []).reduce((sum, m) => sum + m.n, 0),
    [stats]
  );

  const donutSegments = useMemo(() => {
    if (!stats || totalMunicipio === 0) return [];
    let offset = 0;
    return stats.porMunicipio.map((m, i) => {
      const pct = (m.n / totalMunicipio) * 100;
      const seg = { ...m, pct, offset, color: ZONE_PALETTE[i % ZONE_PALETTE.length] };
      offset += pct;
      return seg;
    });
  }, [stats, totalMunicipio]);

  function handleCorteOficial() {
    if (!stats) return;
    downloadCsv('corte-oficial-dif.csv', [
      ['Corte Oficial DIF San Felipe del Progreso', todayLabel()],
      [],
      ['Métrica', 'Valor'],
      ['Total Beneficiarios', stats.totalBeneficiarios],
      ['Escuelas Atendidas', stats.escuelasAtendidas],
      ['Nuevos este mes', stats.nuevosEsteMes],
      ['Expedientes Pendientes', stats.expedientesPendientes],
      ...Object.keys(BARRA_ESTADO).map((e) => [`Estado: ${ESTADOS_REGISTRO[e].etiqueta}`, stats.estadosRegistro?.[e] ?? 0]),
      ['Cobertura documental (%)', stats.coberturaDocumental ?? 0],
      [],
      ['Grado', 'Beneficiarios'],
      ...stats.porGrado.map((g) => [g.grado, g.n]),
      [],
      ['Municipio', 'Beneficiarios'],
      ...stats.porMunicipio.map((m) => [m.municipio, m.n]),
    ]);
  }

  return (
    <AppLayout>
      <div className="flex w-full flex-col gap-space-lg">
        {error && (
          <div className="rounded bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">
            {error}
          </div>
        )}

        {!stats && !error && (
          <div role="status" aria-label="Cargando panel institucional" className="flex flex-col gap-space-lg">
            <div className="h-[120px] rounded bg-pure-white shadow-sm motion-safe:animate-pulse" />
            <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex h-[150px] flex-col gap-space-sm rounded bg-pure-white p-space-lg shadow-sm">
                  <div className="h-3 w-2/3 rounded bg-surface-container motion-safe:animate-pulse" />
                  <div className="h-10 w-1/3 rounded bg-surface-container motion-safe:animate-pulse" />
                </div>
              ))}
            </div>
            <div className="h-[300px] rounded bg-pure-white shadow-sm motion-safe:animate-pulse" />
          </div>
        )}

        {stats && (
          <>
            {/* Header institucional */}
            <div className="flex flex-col justify-between gap-space-md rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up md:flex-row md:items-center">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-space-sm">
                  <span className="rounded bg-primary-container/10 px-2 py-0.5 font-label-sm text-label-sm font-semibold uppercase tracking-wider text-primary-container">
                    Plataforma SIG-DIF
                  </span>
                </div>
                <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary-container">
                  ¡Bienvenido, {user?.nombre?.split(' ')[0] || 'Usuario'}!
                </h1>
                <p className="flex items-center gap-1.5 font-body-md text-body-md text-on-surface-variant">
                  <span className="material-symbols-outlined text-[18px] text-warm-sand">verified</span>
                  <span>
                    Ciclo Operativo y Nutrición Escolar {cicloEscolarActual()} • Municipio de San Felipe del Progreso
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-space-md rounded bg-surface-container-low p-space-sm">
                <div className="flex items-center gap-2 px-space-sm">
                  <span className="material-symbols-outlined text-[20px] text-primary-container">calendar_today</span>
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                      Fecha de Operación
                    </span>
                    <span className="font-data-mono-md text-data-mono-md font-medium text-on-surface">
                      {todayLabel()}
                    </span>
                  </div>
                </div>
                <div className="hidden h-8 w-px bg-border-subtle sm:block" />
                <button
                  type="button"
                  onClick={handleCorteOficial}
                  className="flex h-10 items-center gap-1.5 rounded bg-warm-sand px-space-md font-label-md text-label-md font-semibold text-deep-wine-dark shadow-sm transition-colors duration-200 hover:bg-gold-hover hover:text-pure-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2"
                >
                  <span className="material-symbols-outlined text-[18px]">file_download</span>
                  <span>Corte Oficial</span>
                </button>
              </div>
            </div>

            {/* Métricas principales */}
            <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                label="Total Beneficiarios"
                value={stats.totalBeneficiarios.toLocaleString('es-MX')}
                icon="groups"
                iconBg="bg-primary-container"
                valueColor="text-primary-container"
                foot="Activos en el padrón actual"
                footIcon="how_to_reg"
                footColor="text-status-success"
              />
              <MetricCard
                label="Escuelas Atendidas"
                value={stats.escuelasAtendidas.toLocaleString('es-MX')}
                icon="school"
                iconBg="bg-secondary"
                valueColor="text-primary-container"
                foot="Con CCT asignado"
                footIcon="check_circle"
                footColor="text-status-success"
              />
              <MetricCard
                label="Nuevos este mes"
                value={stats.nuevosEsteMes.toLocaleString('es-MX')}
                icon="person_add"
                iconBg="bg-warm-sand"
                valueColor="text-primary-container"
                foot="Altas activas en el mes en curso"
                footIcon="pending"
                footColor="text-status-warning"
              />
              <MetricCard
                label="Expedientes Pendientes"
                value={stats.expedientesPendientes.toLocaleString('es-MX')}
                icon="assignment_late"
                iconBg="bg-primary-container"
                valueColor="text-status-danger"
                foot={`Preregistro ${(stats.estadosRegistro?.preregistro ?? 0).toLocaleString('es-MX')} + registro completo sin expediente ${(stats.estadosRegistro?.registro_completo ?? 0).toLocaleString('es-MX')}: sin Expediente Integral del ciclo`}
                footIcon="priority_high"
                footColor="text-status-danger"
              />
            </div>

            {/* Estado de registro y cobertura documental del ciclo vigente */}
            {stats.estadosRegistro && (
              <div className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-space-md">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-status-success" />
                      <h2 className="font-headline-sm text-headline-sm text-on-surface">Estado de Registro del Padrón</h2>
                    </div>
                    <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
                      Avance de los alumnos activos: preregistro → registro completo → documentación entregada
                    </p>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Cobertura documental</span>
                    <span className="font-data-mono-lg text-data-mono-lg font-bold text-status-success">
                      {Number(stats.coberturaDocumental || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })}%
                    </span>
                    <span className="font-body-sm text-[11px] text-on-surface-variant">con Expediente Integral del ciclo</span>
                  </div>
                </div>
                <ul className="flex flex-col gap-space-sm">
                  {Object.keys(BARRA_ESTADO).map((e) => {
                    const n = acumularEtapas(stats.estadosRegistro)[e] || 0;
                    const pct = stats.totalBeneficiarios ? (n / stats.totalBeneficiarios) * 100 : 0;
                    return (
                      <li key={e} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-space-sm">
                        {e === 'registro_completo' ? (
                          // Etapa acumulada: el listado filtra por etapa exacta, así que el enlace
                          // lleva solo a quienes aún no tienen expediente y muestra ese número.
                          <div className="flex min-w-0 flex-col py-1 lg:py-0">
                            <span className="truncate font-label-md text-label-md text-on-surface">{ESTADOS_REGISTRO[e].etiqueta}</span>
                            <Link
                              to={`/beneficiarios?registro=${e}`}
                              className="truncate font-body-sm text-[12px] text-on-surface-variant hover:text-primary hover:underline"
                            >
                              {(stats.estadosRegistro[e] || 0).toLocaleString('es-MX')} sin expediente
                            </Link>
                          </div>
                        ) : (
                          <Link
                            to={`/beneficiarios?registro=${e}`}
                            className="truncate py-3.5 font-label-md text-label-md text-on-surface hover:text-primary hover:underline lg:py-0"
                          >
                            {ESTADOS_REGISTRO[e].etiqueta}
                          </Link>
                        )}
                        <div
                          className="h-3 w-full overflow-hidden rounded-full bg-surface-container"
                          role="meter"
                          aria-label={ESTADOS_REGISTRO[e].etiqueta}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(pct * 10) / 10}
                        >
                          {/* Mínimo visible de 2 px para que un valor pequeño no desaparezca. */}
                          <div className={`h-full rounded-full ${BARRA_ESTADO[e]}`} style={{ width: n ? `max(2px, ${pct}%)` : 0 }} />
                        </div>
                        <span className="whitespace-nowrap text-right font-data-mono-sm text-data-mono-sm text-on-surface">
                          {n.toLocaleString('es-MX')} <span className="text-on-surface-variant">({pct.toFixed(1)}%)</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p className="font-body-sm text-[12px] text-on-surface-variant">
                  Registro completo incluye a quienes ya entregaron su documentación. Bajas registradas: {(stats.estadosRegistro.baja || 0).toLocaleString('es-MX')}. El estado se calcula solo con los datos
                  del Formato DIFEM y el expediente archivado.
                </p>
              </div>
            )}

            {/* Gráficos */}
            <div className="grid grid-cols-1 items-stretch gap-space-lg lg:grid-cols-12">
              <div className="flex flex-col justify-between rounded bg-pure-white p-space-lg shadow-sm lg:col-span-7">
                <div className="mb-space-md flex items-center justify-between">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-primary-container" />
                      <h2 className="font-headline-sm text-headline-sm text-on-surface">
                        Beneficiarios por Grado Escolar
                      </h2>
                    </div>
                    <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
                      Distribución de estudiantes inscritos por grado
                    </p>
                  </div>
                  <span className="rounded bg-surface-container-high px-2.5 py-1 font-data-mono-sm text-data-mono-sm font-semibold text-on-surface-variant">
                    Consolidado 2026
                  </span>
                </div>

                {stats.porGrado.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
                    <span className="material-symbols-outlined text-[40px] text-outline-variant">bar_chart</span>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      Aún no hay beneficiarios con grado escolar registrado.
                    </p>
                  </div>
                ) : (
                  <div className="flex h-64 w-full items-end justify-between gap-2 pb-2 pt-6 sm:gap-4">
                    {stats.porGrado.map((g) => (
                      <div key={g.grado} className="group flex h-full flex-1 cursor-pointer flex-col items-center justify-end">
                        <div className="mb-1.5 font-data-mono-sm text-data-mono-sm font-bold text-primary-container opacity-0 transition-opacity group-hover:opacity-100">
                          {g.n}
                        </div>
                        <div className="flex h-full w-full max-w-[48px] items-end overflow-hidden rounded-t bg-surface-container">
                          <div
                            className="w-full rounded-t bg-gradient-to-t from-primary-container to-secondary transition-all duration-500"
                            style={{ height: `${Math.max(6, (g.n / maxGrado) * 100)}%` }}
                          />
                        </div>
                        <span className="mt-2 font-body-md text-body-md font-semibold text-on-surface">
                          {g.grado}
                        </span>
                        <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                          {((g.n / (stats.totalBeneficiarios || 1)) * 100).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-space-sm flex items-center justify-between rounded bg-surface-container-low p-space-sm font-label-sm text-label-sm text-on-surface-variant">
                  <span className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-[16px] text-warm-sand">info</span>
                    Total evaluado: {stats.totalBeneficiarios.toLocaleString('es-MX')} alumnos en{' '}
                    {stats.escuelasAtendidas} planteles.
                  </span>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded bg-pure-white p-space-lg shadow-sm lg:col-span-5">
                <div className="mb-space-md flex items-center justify-between">
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-warm-sand" />
                      <h2 className="font-headline-sm text-headline-sm text-on-surface">Distribución por Municipio</h2>
                    </div>
                    <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">Cobertura territorial</p>
                  </div>
                  <span className="material-symbols-outlined text-[22px] text-warm-sand">map</span>
                </div>

                {donutSegments.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
                    <span className="material-symbols-outlined text-[40px] text-outline-variant">map</span>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      Aún no hay beneficiarios con municipio registrado.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-space-lg py-space-sm sm:flex-row">
                    <div className="relative flex h-44 w-44 shrink-0 items-center justify-center">
                      <svg className="h-full w-full -rotate-90" viewBox="0 0 100 100">
                        <circle cx="50" cy="50" fill="transparent" r="38" stroke="#f0eded" strokeWidth="15" />
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.municipio}
                            cx="50"
                            cy="50"
                            fill="transparent"
                            r="38"
                            stroke={seg.color}
                            strokeDasharray={`${seg.pct * 2.3876} ${238.76 - seg.pct * 2.3876}`}
                            strokeDashoffset={-seg.offset * 2.3876}
                            strokeWidth="15"
                            className="transition-all duration-500 hover:opacity-90"
                          />
                        ))}
                      </svg>
                      <div className="pointer-events-none absolute flex flex-col items-center justify-center text-center">
                        <span className="font-headline-sm text-headline-sm leading-none text-primary-container">
                          {stats.porMunicipio.length}
                        </span>
                        <span className="mt-1 font-label-sm text-label-sm uppercase text-on-surface-variant">
                          {stats.porMunicipio.length === 1 ? 'Municipio' : 'Municipios'}
                        </span>
                      </div>
                    </div>
                    <div className="flex w-full flex-col gap-space-sm">
                      {donutSegments.map((seg) => (
                        <div
                          key={seg.municipio}
                          className="flex items-center justify-between rounded p-2 transition-colors hover:bg-surface-container-low"
                        >
                          <div className="flex items-center gap-2">
                            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                            <span className="font-label-md text-label-md leading-tight text-on-surface">
                              {seg.municipio}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="font-data-mono-md text-data-mono-md font-semibold text-primary-container">
                              {seg.n}
                            </span>
                            <span className="block font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                              {seg.pct.toFixed(0)}%
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Actividad reciente */}
            <div className="flex flex-col overflow-hidden rounded bg-pure-white shadow-sm">
              <div className="flex flex-col gap-space-sm bg-pure-white p-space-lg sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[22px] text-primary-container">
                      history_toggle_off
                    </span>
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">Actividad Reciente</h2>
                    <span className="rounded bg-warm-sand/40 px-2 py-0.5 font-label-sm text-label-sm text-primary-container">
                      {stats.actividadHoy.toLocaleString('es-MX')} {stats.actividadHoy === 1 ? 'movimiento' : 'movimientos'} hoy
                    </span>
                  </div>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    Últimos movimientos registrados en la bitácora: altas, documentos, reportes, cargas y casos
                  </p>
                </div>
                {isAdmin(user?.rol) && (
                  <Link
                    to="/auditoria"
                    className="flex items-center gap-1.5 self-start rounded bg-primary-container px-space-md py-2 font-label-md text-label-md text-pure-white no-underline shadow-sm transition-colors duration-200 hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 sm:self-auto"
                  >
                    <span className="material-symbols-outlined text-[18px]">visibility</span>
                    <span>Ver Historial Completo</span>
                  </Link>
                )}
              </div>
              <div className="w-full overflow-x-auto">
                <table className="tabla-tarjetas w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-warm-sand/35 text-primary-container">
                      <th className="px-space-md py-3 font-label-sm text-label-sm uppercase tracking-wider">
                        Movimiento
                      </th>
                      <th className="px-space-md py-3 font-label-sm text-label-sm uppercase tracking-wider">
                        Detalle
                      </th>
                      <th className="px-space-md py-3 font-label-sm text-label-sm uppercase tracking-wider">
                        Usuario
                      </th>
                      <th className="px-space-md py-3 text-right font-label-sm text-label-sm uppercase tracking-wider">
                        Hora
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.actividad.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-space-md py-10">
                          <div className="flex flex-col items-center gap-2 text-center">
                            <span className="material-symbols-outlined text-[40px] text-outline-variant">event_busy</span>
                            <p className="font-body-sm text-body-sm text-on-surface-variant">Sin actividad registrada todavía.</p>
                          </div>
                        </td>
                      </tr>
                    )}
                    {stats.actividad.map((e, i) => {
                      const mov = describirMovimiento(e);
                      return (
                        <tr
                          key={e.id}
                          className={`transition-colors hover:bg-surface-container-low ${
                            i % 2 === 0 ? 'bg-pure-white' : 'bg-surface-container-low/40'
                          }`}
                        >
                          <td data-label="Movimiento" className="whitespace-nowrap px-space-md py-3.5">
                            <span className="inline-flex items-center gap-2 font-label-md text-label-md font-semibold text-on-surface">
                              <span className="material-symbols-outlined text-[18px] text-primary-container">{mov.icono}</span>
                              {mov.texto}
                            </span>
                          </td>
                          <td data-label="Detalle" className="max-w-[22rem] px-space-md py-3.5 font-body-sm text-body-sm text-on-surface">
                            {e.enlace ? (
                              <Link
                                to={e.enlace}
                                className="block truncate py-[13px] text-on-surface no-underline transition-colors hover:text-primary-container hover:underline lg:py-0"
                                title={e.referencia || ''}
                              >
                                {e.referencia || 'Ver registro'}
                              </Link>
                            ) : (
                              <span className="block truncate" title={e.referencia || ''}>
                                {e.referencia || '—'}
                              </span>
                            )}
                          </td>
                          <td data-label="Usuario" className="whitespace-nowrap px-space-md py-3.5 font-body-sm text-body-sm text-on-surface-variant">
                            {e.usuario}
                          </td>
                          <td data-label="Hora" className="whitespace-nowrap px-space-md py-3.5 text-right font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                            {horaMovimiento(e.fecha)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-col items-center justify-between gap-space-sm bg-surface-container-low p-space-md font-label-sm text-label-sm text-on-surface-variant sm:flex-row">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-warm-sand">cloud_sync</span>
                  <span>
                    Se actualiza cada minuto
                    {actualizado &&
                      ` · última actualización ${actualizado.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`}
                  </span>
                </div>
                <div className="font-data-mono-sm text-data-mono-sm">
                  Mostrando los {stats.actividad.length} movimientos más recientes
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}

function MetricCard({ label, value, icon, iconBg, valueColor, foot, footIcon, footColor }) {
  return (
    <div className="group relative flex flex-col justify-between overflow-hidden rounded bg-pure-white p-space-lg shadow-sm transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-md motion-reduce:hover:translate-y-0">
      <div className="absolute left-0 right-0 top-0 h-[3px] bg-warm-sand" />
      <div className="flex items-start justify-between">
        <div className="flex flex-col">
          <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
            {label}
          </span>
          <span className={`mt-1 font-headline-xl text-headline-xl ${valueColor}`}>{value}</span>
        </div>
        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-pure-white shadow-sm transition-transform duration-200 group-hover:scale-105 ${iconBg}`}>
          <span className="material-symbols-outlined text-[24px]">{icon}</span>
        </div>
      </div>
      <div className={`mt-space-md flex items-center gap-1.5 pt-space-sm font-label-md text-label-md ${footColor}`}>
        <span className="material-symbols-outlined text-[18px]">{footIcon}</span>
        <span className="font-body-sm text-body-sm font-normal text-on-surface-variant">{foot}</span>
      </div>
    </div>
  );
}
