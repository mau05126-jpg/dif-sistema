import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { isAdmin } from '../utils/roles.js';

// Se anida dentro de <PrivateRoute> (que ya garantiza sesión activa), así que
// aquí solo se verifica el rol. Un Operador o Consultor que navegue
// directamente a una ruta exclusiva de Admin es redirigido al Dashboard.
export default function AdminRoute() {
  const { user } = useAuth();
  if (!isAdmin(user?.rol)) return <Navigate to="/" replace />;
  return <Outlet />;
}
