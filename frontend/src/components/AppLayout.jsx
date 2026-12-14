import { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { isAdmin, roleBadgeClass, roleLabel } from '../utils/roles.js';
import logoDif from '../assets/logo-dif.jpg';

// Mirrors "02 - Dashboard Principal" / "03 - Gestión de Beneficiarios" sidebar
// exactly. Every item routes to a real screen; an item without `path` would
// render as an inert button that shows a short "coming soon" notice.
// `adminOnly` items are hidden entirely for Operador/Consultor — AdminRoute
// (App.jsx) blocks direct navigation to them regardless of the sidebar.
const NAV_ITEMS = [
  { path: '/', label: 'Dashboard Principal', icon: 'dashboard', end: true },
  { path: '/beneficiarios', label: 'Beneficiarios', icon: 'groups' },
  { path: '/escuelas', label: 'Escuelas y CCT', icon: 'school' },
  { path: '/busqueda-avanzada', label: 'Búsqueda Avanzada', icon: 'manage_search' },
  { path: '/reportes', label: 'Reportes Oficiales', icon: 'analytics' },
  { path: '/auditoria', label: 'Auditoría y Seguridad', icon: 'verified_user', adminOnly: true },
  { path: '/usuarios', label: 'Usuarios y Roles', icon: 'admin_panel_settings', adminOnly: true },
  { path: '/admin/entregas', label: 'Cargar Entregas', icon: 'upload_file', adminOnly: true },
];

function initialsOf(name = '') {
  return name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

export default function AppLayout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [notice, setNotice] = useState('');
  // Menú lateral en pantallas < lg: cajón que se abre con el botón hamburguesa.
  const [menuAbierto, setMenuAbierto] = useState(false);
  const cerrarMenu = () => setMenuAbierto(false);

  function handleLogout() {
    logout();
    navigate('/login');
  }

  function showComingSoon(label) {
    setNotice(`${label}: módulo en desarrollo`);
    setTimeout(() => setNotice(''), 2200);
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin(user?.rol));

  const navItemClass = ({ isActive }) =>
    `group flex min-h-[44px] items-center gap-space-sm rounded border-l-4 px-space-md py-space-sm no-underline transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand ${
      isActive
        ? 'border-warm-sand bg-deep-wine-dark font-semibold text-pure-white shadow-sm'
        : 'border-transparent text-pure-white/90 hover:bg-deep-wine-dark/70 hover:text-pure-white'
    }`;

  return (
    <div className="font-body-md text-body-md text-on-surface antialiased">
      {notice && (
        <div className="fixed left-4 right-4 top-20 z-[60] rounded bg-on-surface px-4 py-2.5 text-sm font-medium text-pure-white shadow-lg sm:left-auto sm:right-6">
          {notice}
        </div>
      )}

      {/* Fondo del cajón del menú (solo < lg, con el menú abierto) */}
      {menuAbierto && (
        <div className="fixed inset-0 z-40 bg-on-surface/50 lg:hidden" aria-hidden="true" onClick={cerrarMenu} />
      )}

      {/* Sidebar: fijo desde lg; en pantallas menores es un cajón deslizable */}
      <aside
        id="menu-lateral"
        className={`fixed left-0 top-0 z-50 flex h-full w-[250px] max-w-[85vw] flex-col justify-between overflow-y-auto bg-primary-container shadow-[0_1px_8px_rgba(0,0,0,0.04)] transition-transform duration-200 lg:translate-x-0 ${
          menuAbierto ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col">
          <div className="flex h-16 items-center gap-space-sm bg-deep-wine-dark px-space-md">
            <img src={logoDif} alt="Logo DIF" className="h-9 w-9 rounded-full object-cover shadow-sm" />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="font-headline-sm text-headline-sm leading-tight text-pure-white">DIF Escolar</span>
              <span className="font-label-sm text-label-sm uppercase tracking-wider text-warm-sand">
                San Felipe del Progreso
              </span>
            </div>
            <button
              type="button"
              onClick={cerrarMenu}
              aria-label="Cerrar menú"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-pure-white hover:bg-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand lg:hidden"
            >
              <span className="material-symbols-outlined text-[22px]">close</span>
            </button>
          </div>
          <div className="px-space-md pb-space-xs pt-space-md">
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-warm-sand/80">
              Navegación Institucional
            </span>
          </div>
          <nav className="flex flex-col gap-1 px-space-sm">
            {visibleNavItems.map((item) =>
              item.path ? (
                <NavLink key={item.label} to={item.path} end={item.end} className={navItemClass} onClick={cerrarMenu}>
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
              <span className="font-data-mono-sm text-data-mono-sm text-warm-sand">2025-2027</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="lg:pl-[250px]">
        <header className="fixed left-0 right-0 top-0 z-30 flex h-16 items-center justify-between gap-space-sm bg-pure-white px-space-sm shadow-[0_1px_8px_rgba(0,0,0,0.04)] sm:px-space-md lg:left-[250px] lg:px-space-lg">
          <div className="flex min-w-0 items-center gap-space-sm md:gap-space-md">
            <button
              type="button"
              onClick={() => setMenuAbierto(true)}
              aria-label="Abrir menú de navegación"
              aria-controls="menu-lateral"
              aria-expanded={menuAbierto}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-primary hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container lg:hidden"
            >
              <span className="material-symbols-outlined text-[26px]">menu</span>
            </button>
            <div className="flex min-w-0 items-center gap-space-sm">
              <img src={logoDif} alt="Logo DIF" className="h-8 w-8 shrink-0 rounded-full object-cover shadow-sm" />
              <span className="truncate font-headline-sm text-[16px] leading-tight text-on-surface sm:text-headline-sm">
                Sistema DIF Municipal
              </span>
            </div>
            <div className="hidden items-center gap-space-xs rounded-full border border-border-subtle bg-surface-container-low px-space-sm py-1 xl:flex">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-success opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-status-success" />
              </span>
              <span className="whitespace-nowrap font-label-sm text-label-sm text-status-success">Servidor en Línea</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-space-xs sm:gap-space-md">
            <div className="flex items-center gap-space-sm">
              <div className="hidden h-8 w-8 items-center justify-center rounded-full bg-primary sm:flex">
                <span className="material-symbols-outlined text-[18px] text-on-primary">person</span>
              </div>
              <div className="hidden flex-col text-left md:flex">
                <span className="font-label-md text-label-md text-on-surface">{user?.nombre}</span>
                <span
                  className={`mt-0.5 inline-flex w-fit items-center rounded-full px-space-xs py-0.5 font-label-sm text-[10px] font-semibold uppercase tracking-wider ${roleBadgeClass(user?.rol)}`}
                >
                  {roleLabel(user?.rol)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/cambiar-password')}
              title="Cambiar contraseña"
              aria-label="Cambiar contraseña"
              className="flex h-11 w-11 items-center justify-center rounded text-on-surface-variant transition-colors hover:bg-surface-container hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
            >
              <span className="material-symbols-outlined text-[20px]">key</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Cerrar Sesión"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-space-xs rounded bg-secondary px-space-sm py-1.5 font-label-md text-label-md text-pure-white shadow-sm transition-colors duration-200 hover:bg-on-secondary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-offset-2"
            >
              <span className="material-symbols-outlined text-[16px]">logout</span>
              <span className="hidden sm:inline">Cerrar Sesión</span>
            </button>
          </div>
        </header>

        <main className="min-h-screen w-full min-w-0 bg-surface-neutral px-space-sm pb-space-xl pt-[5.5rem] sm:px-space-md lg:px-space-lg">{children}</main>
      </div>
    </div>
  );
}

export { initialsOf };
