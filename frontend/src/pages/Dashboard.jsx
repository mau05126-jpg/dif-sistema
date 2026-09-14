import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import AppLayout from '../components/AppLayout.jsx';
import {
  IconCheckCircle,
  IconFolder,
  IconSpinner,
  IconTrendingUp,
  IconUserPlus,
  IconUsers,
  IconWarning,
} from '../components/icons.jsx';

const STATUS_STYLE = {
  abierto: { label: 'Abierto', badge: 'bg-warning-light text-orange-700', dot: 'bg-warning' },
  en_proceso: { label: 'En Proceso', badge: 'bg-primary-light text-primary-active', dot: 'bg-primary' },
  cerrado: { label: 'Cerrado', badge: 'bg-success-light text-success-hover', dot: 'bg-success' },
};

const today = new Date().toLocaleDateString('es-MX', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export default function Dashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    client
      .get('/dashboard/stats')
      .then((res) => {
        if (!cancelled) setStats(res.data);
      })
      .catch(() => {
        if (!cancelled) setError('No se pudieron cargar las estadísticas del sistema.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const totalCasos = stats ? stats.casosAbiertos + stats.casosEnProceso + stats.casosCerrados : 0;

  const donutSegments = useMemo(() => {
    if (!stats || totalCasos === 0) return [];
    const items = [
      { key: 'abierto', n: stats.casosAbiertos, color: '#fd7e14' },
      { key: 'en_proceso', n: stats.casosEnProceso, color: '#0066CC' },
      { key: 'cerrado', n: stats.casosCerrados, color: '#28a745' },
    ];
    let offset = 0;
    return items.map((it) => {
      const pct = (it.n / totalCasos) * 100;
      const seg = { ...it, pct, offset };
      offset += pct;
      return seg;
    });
  }, [stats, totalCasos]);

  const maxTipo = useMemo(
    () => Math.max(1, ...(stats?.porTipoApoyo || []).map((t) => t.n)),
    [stats]
  );

  return (
    <AppLayout title="Sistema de Información DIF" subtitle="Panel de control institucional">
      {error && (
        <div className="rounded-lg border border-danger/20 bg-danger-light px-4 py-3 text-sm font-medium text-danger-hover">
          {error}
        </div>
      )}

      {!stats && !error && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-6 text-slate-500 shadow-card">
          <IconSpinner className="h-5 w-5" />
          <span>Cargando estadísticas...</span>
        </div>
      )}

      {stats && (
        <>
          {/* Welcome banner */}
          <div className="flex flex-col gap-3 rounded-xl bg-white p-5 shadow-card md:flex-row md:items-center md:justify-between">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-bold uppercase tracking-wider text-primary">Panel Institucional</span>
                <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                <span className="capitalize">{today}</span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                ¡Bienvenido, {user?.nombre?.split(' ')[0] || 'usuario'}!
              </h1>
              <p className="text-sm text-slate-500">
                Panel de control del Sistema de Registro de Beneficiarios · DIF
              </p>
            </div>
            <Link
              to="/beneficiarios?nuevo=1"
              className="flex items-center justify-center gap-2 self-start rounded bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-primary-hover md:self-auto"
            >
              <IconUserPlus className="h-[18px] w-[18px]" />
              <span>Nuevo Beneficiario</span>
            </Link>
          </div>

          {/* Stat cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              accent="#0066CC"
              label="Total Beneficiarios"
              value={stats.totalBeneficiarios.toLocaleString('es-MX')}
              icon={<IconUsers className="h-6 w-6" />}
              iconBg="bg-primary/10 text-primary"
              footNote="Activos en el padrón"
              trend="up"
            />
            <StatCard
              accent="#fd7e14"
              label="Casos Abiertos"
              value={stats.casosAbiertos.toLocaleString('es-MX')}
              icon={<IconFolder className="h-6 w-6" />}
              iconBg="bg-warning/10 text-orange-600"
              footNote="Requieren atención"
            />
            <StatCard
              accent="#0066CC"
              label="Casos en Proceso"
              value={stats.casosEnProceso.toLocaleString('es-MX')}
              icon={<IconWarning className="h-6 w-6" />}
              iconBg="bg-primary/10 text-primary"
              footNote="En seguimiento activo"
            />
            <StatCard
              accent="#28a745"
              label="Casos Cerrados"
              value={stats.casosCerrados.toLocaleString('es-MX')}
              icon={<IconCheckCircle className="h-6 w-6" />}
              iconBg="bg-success/10 text-success-hover"
              footNote="Resueltos satisfactoriamente"
            />
          </div>

          {/* Charts row */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="flex flex-col justify-between rounded-xl bg-white p-5 shadow-card lg:col-span-2">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">Casos por Tipo de Apoyo</h2>
                  <p className="text-sm text-slate-500">Distribución de casos registrados por categoría</p>
                </div>
              </div>
              {stats.porTipoApoyo.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">Aún no hay casos registrados.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {stats.porTipoApoyo.map((t) => (
                    <div key={t.tipo_apoyo} className="flex items-center gap-3">
                      <span className="w-36 flex-shrink-0 truncate text-sm font-medium text-slate-700">
                        {t.tipo_apoyo}
                      </span>
                      <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-500"
                          style={{ width: `${(t.n / maxTipo) * 100}%` }}
                        />
                      </div>
                      <span className="w-8 flex-shrink-0 text-right text-sm font-bold text-slate-900">{t.n}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-xl bg-white p-5 shadow-card">
              <div className="mb-2">
                <h2 className="text-lg font-semibold text-slate-900">Estado de Casos</h2>
                <p className="text-sm text-slate-500">Distribución general</p>
              </div>
              {totalCasos === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">Sin casos registrados</p>
              ) : (
                <>
                  <div className="relative mx-auto my-2 flex items-center justify-center">
                    <svg className="h-40 w-40 -rotate-90" viewBox="0 0 36 36">
                      <circle cx="18" cy="18" r="14" fill="transparent" stroke="#eef1f5" strokeWidth="4.5" />
                      {donutSegments.map((seg) => (
                        <circle
                          key={seg.key}
                          cx="18"
                          cy="18"
                          r="14"
                          fill="transparent"
                          stroke={seg.color}
                          strokeWidth="4.5"
                          strokeDasharray={`${seg.pct} ${100 - seg.pct}`}
                          strokeDashoffset={-seg.offset}
                        />
                      ))}
                    </svg>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-2xl font-bold leading-tight text-slate-900">{totalCasos}</span>
                      <span className="text-[11px] uppercase text-slate-500">Casos</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 pt-2">
                    {donutSegments.map((seg) => (
                      <div key={seg.key} className="flex items-center gap-2 rounded bg-slate-50 p-1.5">
                        <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                        <span className="min-w-0 flex-1 truncate text-sm text-slate-700">
                          {STATUS_STYLE[seg.key].label}
                        </span>
                        <span className="text-sm font-bold text-slate-900">{seg.n}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Recent cases table */}
          <div className="flex flex-col overflow-hidden rounded-xl bg-white shadow-card">
            <div className="flex flex-col gap-1 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Casos Recientes</h2>
                <p className="text-sm text-slate-500">Últimos 5 casos registrados en el sistema</p>
              </div>
              <Link
                to="/casos"
                className="self-start rounded bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20 sm:self-auto"
              >
                Ver Todo
              </Link>
            </div>
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-primary-active text-white">
                    <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Beneficiario</th>
                    <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Tipo de Apoyo</th>
                    <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider">Estado</th>
                    <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.recientes.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-400">
                        Sin casos registrados todavía.
                      </td>
                    </tr>
                  )}
                  {stats.recientes.map((c, i) => {
                    const style = STATUS_STYLE[c.estado] || STATUS_STYLE.abierto;
                    return (
                      <tr
                        key={c.id}
                        className={`${i % 2 === 0 ? 'bg-white' : 'bg-slate-50'} transition-colors hover:bg-primary-light`}
                      >
                        <td className="px-4 py-3">
                          <Link to={`/casos/${c.id}`} className="font-medium text-slate-900 hover:text-primary">
                            {c.beneficiario_nombre} {c.beneficiario_apellido}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-600">{c.tipo_apoyo}</td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${style.badge}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                            {style.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-500">
                          {c.fecha_apertura?.slice(0, 10) || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </AppLayout>
  );
}

function StatCard({ accent, label, value, icon, iconBg, footNote, trend }) {
  return (
    <div className="group relative flex flex-col justify-between overflow-hidden rounded-xl bg-white p-4 shadow-card transition-shadow hover:shadow-md">
      <div className="absolute left-0 right-0 top-0 h-1" style={{ backgroundColor: accent }} />
      <div className="flex items-start justify-between">
        <div className="flex flex-col">
          <span className="text-xs font-semibold uppercase text-slate-500">{label}</span>
          <span className="mt-1 text-3xl font-bold text-slate-900">{value}</span>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${iconBg}`}>{icon}</div>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-slate-50 pt-2">
        {trend === 'up' ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
            <IconTrendingUp className="h-3.5 w-3.5" /> activo
          </span>
        ) : (
          <span />
        )}
        <span className="text-xs text-slate-500">{footNote}</span>
      </div>
    </div>
  );
}
