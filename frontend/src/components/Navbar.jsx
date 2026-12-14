import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import logoDif from '../assets/logo-dif.jpg';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;

  function handleLogout() {
    logout();
    navigate('/login');
  }

  return (
    <header className="navbar flex-wrap gap-x-4 gap-y-1 px-3 sm:gap-x-8 sm:px-6">
      <div className="navbar-brand min-w-0">
        <img src={logoDif} alt="Logo DIF" className="navbar-brand-logo" />
        <span className="truncate">DIF · Registro de Beneficiarios</span>
      </div>
      <nav className="navbar-links order-last w-full basis-full gap-x-5 overflow-x-auto sm:order-none sm:w-auto sm:basis-auto">
        <NavLink to="/" end className={({ isActive }) => `inline-flex min-h-[44px] items-center whitespace-nowrap lg:min-h-0 ${isActive ? 'active' : ''}`}>
          Dashboard
        </NavLink>
        <NavLink to="/beneficiarios" className={({ isActive }) => `inline-flex min-h-[44px] items-center whitespace-nowrap lg:min-h-0 ${isActive ? 'active' : ''}`}>
          Beneficiarios
        </NavLink>
        <NavLink to="/casos" className={({ isActive }) => `inline-flex min-h-[44px] items-center whitespace-nowrap lg:min-h-0 ${isActive ? 'active' : ''}`}>
          Casos
        </NavLink>
      </nav>
      <div className="navbar-user ml-auto">
        <span className="hidden sm:inline">{user.nombre}</span>
        <button onClick={handleLogout} className="btn btn-ghost">
          Salir
        </button>
      </div>
    </header>
  );
}
