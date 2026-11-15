import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage } from '../utils/roles.js';

// Se anida dentro de <PrivateRoute>. Protege las pantallas de alta/edición
// (formularios) para que solo Admin y Operador puedan abrirlas, igual que
// requireRole('admin','operador') en el backend. Un Consultor que navegue
// directamente a /beneficiarios/nuevo o /casos/nuevo es redirigido al Dashboard.
export default function ManagerRoute() {
  const { user } = useAuth();
  if (!canManage(user?.rol)) return <Navigate to="/" replace />;
  return <Outlet />;
}
