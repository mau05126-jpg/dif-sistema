import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { IconBell, IconDashboard, IconFolder, IconLogout, IconUsers } from './icons.jsx';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: IconDashboard, end: true },
  { to: '/beneficiarios', label: 'Beneficiarios', icon: IconUsers },
  { to: '/casos', label: 'Casos', icon: IconFolder },
];

function initialsOf(name = '') {
  return name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export default function AppLayout({ title, subtitle, children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate('/login');
  }

  return (
    <div className="font-sans text-[#141d23] antialiased">
      {/* Sidebar */}
      <aside className="fixed left-0 top-0 z-40 flex h-full w-[250px] flex-col justify-between border-r border-slate-200 bg-white">
        <div className="flex flex-col">
          <div className="flex h-16 items-center gap-2.5 px-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <IconUsers className="h-5 w-5" />
            </div>
            <div className="flex flex-col leading-tight">
              <span className="text-sm font-bold uppercase tracking-tight text-primary">DIF</span>
              <span className="text-xs text-slate-500">Registro de Beneficiarios</span>
            </div>
          </div>
          <nav className="flex flex-col gap-1 px-3 py-3">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="m-3 rounded-lg bg-slate-50 p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Sistema</span>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">v1.0</span>
          </div>
          <p className="text-xs font-semibold text-slate-700">DIF · Plataforma Institucional</p>
        </div>
      </aside>

      {/* Main column */}
      <div className="min-h-screen bg-[#F8F9FA] pl-[250px]">
        <header className="fixed left-[250px] right-0 top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-6 backdrop-blur-md">
          <div className="flex flex-col justify-center leading-tight">
            <span className="text-base font-semibold text-slate-900">{title}</span>
            {subtitle && <span className="text-xs text-slate-500">{subtitle}</span>}
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              aria-label="Notificaciones"
              className="relative rounded p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
            >
              <IconBell className="h-5 w-5" />
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />
            </button>
            <div className="h-8 w-px bg-slate-200" />
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                {initialsOf(user?.nombre || '?')}
              </div>
              <div className="hidden flex-col text-left leading-tight sm:flex">
                <span className="text-sm font-semibold text-slate-900">{user?.nombre}</span>
                <span className="text-xs capitalize text-slate-500">{user?.rol?.replace('_', ' ')}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded bg-danger px-3 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-danger-hover"
            >
              <IconLogout className="h-4 w-4" />
              <span className="hidden sm:inline">Cerrar Sesión</span>
            </button>
          </div>
        </header>

        <main className="w-full pt-16">
          <div className="flex flex-col gap-5 p-5 lg:p-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
