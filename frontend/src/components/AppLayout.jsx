import { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// Mirrors "02 - Dashboard Principal" / "03 - Gestión de Beneficiarios" sidebar
// exactly. Only Dashboard and Beneficiarios have real screens behind them;
// the rest of the institutional nav is shown for visual fidelity but is
// inert (clicking surfaces a short "coming soon" notice instead of a 404).
const NAV_ITEMS = [
  { path: '/', label: 'Dashboard Principal', icon: 'dashboard', end: true },
  { path: '/beneficiarios', label: 'Beneficiarios', icon: 'groups' },
  { path: null, label: 'Escuelas y CCT', icon: 'school' },
  { path: null, label: 'Búsqueda Avanzada', icon: 'manage_search' },
  { path: null, label: 'Reportes Oficiales', icon: 'analytics' },
  { path: null, label: 'Auditoría y Seguridad', icon: 'verified_user' },
  { path: null, label: 'Usuarios y Roles', icon: 'admin_panel_settings' },
];

function initialsOf(name = '') {
  return name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

export default function AppLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [notice, setNotice] = useState('');

  function handleLogout() {
    logout();
    navigate('/login');
  }

  function showComingSoon(label) {
    setNotice(`${label}: módulo en desarrollo`);
    setTimeout(() => setNotice(''), 2200);
  }

  const navItemClass = ({ isActive }) =>
    `flex items-center gap-space-sm px-space-md py-space-sm rounded transition-colors group ${
      isActive
        ? 'bg-deep-wine-dark text-pure-white border-l-4 border-warm-sand font-semibold'
        : 'text-pure-white/90 hover:bg-deep-wine-dark hover:text-pure-white'
    }`;

  return (
    <div className="font-body-md text-body-md text-on-surface antialiased">
      {notice && (
        <div className="fixed right-6 top-20 z-[60] rounded bg-on-surface px-4 py-2.5 text-sm font-medium text-pure-white shadow-lg">
          {notice}
        </div>
      )}

      {/* Sidebar */}
      <aside className="fixed left-0 top-0 z-50 flex h-full w-[250px] flex-col justify-between bg-primary-container shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
        <div className="flex flex-col">
          <div className="flex h-16 items-center gap-space-sm bg-deep-wine-dark px-space-md">
            <span className="material-symbols-outlined text-2xl text-warm-sand">local_dining</span>
            <div className="flex flex-col">
              <span className="font-headline-sm text-headline-sm leading-tight text-pure-white">DIF Escolar</span>
              <span className="font-label-sm text-label-sm uppercase tracking-wider text-warm-sand">
                San Felipe del Progreso
              </span>
            </div>
          </div>
          <div className="px-space-md pb-space-xs pt-space-md">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-warm-sand/80">
              Navegación Institucional
            </span>
          </div>
          <nav className="flex flex-col gap-1 px-space-sm">
            {NAV_ITEMS.map((item) =>
              item.path ? (
                <NavLink key={item.label} to={item.path} end={item.end} className={navItemClass}>
                  <span className="material-symbols-outlined text-[20px] text-warm-sand group-hover:text-tertiary-fixed">
                    {item.icon}
                  </span>
                  <span className="font-body-md text-body-md">{item.label}</span>
                </NavLink>
              ) : (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => showComingSoon(item.label)}
                  className="group flex items-center gap-space-sm rounded px-space-md py-space-sm text-left text-pure-white/90 transition-colors hover:bg-deep-wine-dark hover:text-pure-white"
                >
                  <span className="material-symbols-outlined text-[20px] text-warm-sand group-hover:text-tertiary-fixed">
                    {item.icon}
                  </span>
                  <span className="font-body-md text-body-md">{item.label}</span>
                </button>
              )
            )}
          </nav>
        </div>
        <div className="bg-deep-wine-dark p-space-md">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[20px] text-warm-sand">balance</span>
            <div className="flex flex-col">
              <span className="font-label-sm text-label-sm text-pure-white">Gobierno Municipal</span>
              <span className="font-data-mono-sm text-data-mono-sm text-warm-sand">2022-2024</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="pl-[250px]">
        <header className="fixed left-[250px] right-0 top-0 z-40 flex h-16 items-center justify-between bg-pure-white px-space-lg shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
          <div className="flex items-center gap-space-md">
            <div className="flex items-center gap-space-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-container text-pure-white">
                <span className="material-symbols-outlined text-[18px]">account_balance</span>
              </div>
              <span className="font-headline-sm text-headline-sm leading-tight text-on-surface">
                Sistema DIF Municipal
              </span>
            </div>
            <div className="flex items-center gap-space-xs rounded-full border border-border-subtle bg-surface-container-low px-space-sm py-1">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-success opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-status-success" />
              </span>
              <span className="font-label-sm text-label-sm text-status-success">Servidor en Línea</span>
            </div>
          </div>
          <div className="flex items-center gap-space-md">
            <div className="flex items-center gap-space-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary">
                <span className="material-symbols-outlined text-[18px] text-on-primary">person</span>
              </div>
              <div className="flex flex-col text-left">
                <span className="font-label-md text-label-md text-on-surface">{user?.nombre}</span>
                <span className="font-label-sm text-label-sm capitalize text-on-surface-variant">
                  {user?.rol?.replace('_', ' ')}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-space-xs rounded bg-secondary px-space-sm py-1.5 font-label-md text-label-md text-pure-white transition-colors hover:bg-on-secondary-container"
            >
              <span className="material-symbols-outlined text-[16px]">logout</span>
              <span>Cerrar Sesión</span>
            </button>
          </div>
        </header>

        <main className="min-h-screen w-full bg-surface-neutral px-space-lg py-space-lg pt-16">{children}</main>
      </div>
    </div>
  );
}

export { initialsOf };
