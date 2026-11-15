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
    <header className="navbar">
      <div className="navbar-brand">
        <img src={logoDif} alt="Logo DIF" className="navbar-brand-logo" />
        <span>DIF · Registro de Beneficiarios</span>
      </div>
      <nav className="navbar-links">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
          Dashboard
        </NavLink>
        <NavLink to="/beneficiarios" className={({ isActive }) => (isActive ? 'active' : '')}>
          Beneficiarios
        </NavLink>
        <NavLink to="/casos" className={({ isActive }) => (isActive ? 'active' : '')}>
          Casos
        </NavLink>
      </nav>
      <div className="navbar-user">
        <span>{user.nombre}</span>
        <button onClick={handleLogout} className="btn btn-ghost">
          Salir
        </button>
      </div>
    </header>
  );
}
