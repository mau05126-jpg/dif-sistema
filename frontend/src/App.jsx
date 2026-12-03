import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import PrivateRoute from './components/PrivateRoute.jsx';
import AdminRoute from './components/AdminRoute.jsx';
import ManagerRoute from './components/ManagerRoute.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Beneficiarios from './pages/Beneficiarios.jsx';
import BeneficiarioForm from './pages/BeneficiarioForm.jsx';
import BeneficiarioDetalle from './pages/BeneficiarioDetalle.jsx';
import Casos from './pages/Casos.jsx';
import CasoForm from './pages/CasoForm.jsx';
import Escuelas from './pages/Escuelas.jsx';
import BusquedaAvanzada from './pages/BusquedaAvanzada.jsx';
import ReportesOficiales from './pages/ReportesOficiales.jsx';
import AuditoriaForense from './pages/AuditoriaForense.jsx';
import UsuariosRoles from './pages/UsuariosRoles.jsx';
import CargaPadron from './pages/CargaPadron.jsx';
import CargaEntregas from './pages/CargaEntregas.jsx';
import RegistroPdf from './pages/RegistroPdf.jsx';
import CambiarPassword from './pages/CambiarPassword.jsx';
import { useAuth } from './context/AuthContext.jsx';

// Dashboard and Beneficiarios ship their own sidebar/topbar chrome (AppLayout),
// so the classic top Navbar is only rendered for the pages that still use it.
const SELF_LAYOUT_PATHS = new Set([
  '/login',
  '/',
  '/beneficiarios',
  '/escuelas',
  '/busqueda-avanzada',
  '/reportes',
  '/auditoria',
  '/usuarios',
  '/admin/carga-padron',
  '/admin/entregas',
  '/cambiar-password',
]);

// /beneficiarios/:id (the read-only expediente) ships AppLayout too; /nuevo
// and /:id/editar stay on the legacy Navbar until those screens are redone.
const BENEFICIARIO_DETALLE_RE = /^\/beneficiarios\/(?!nuevo$)[^/]+$/;

export default function App() {
  const location = useLocation();
  const { user } = useAuth();

  // Contraseña temporal pendiente: ninguna otra pantalla hasta reemplazarla.
  if (user?.debeCambiarPassword && location.pathname !== '/login') return <CambiarPassword obligatorio />;

  const hasOwnLayout =
    SELF_LAYOUT_PATHS.has(location.pathname) || BENEFICIARIO_DETALLE_RE.test(location.pathname);

  return (
    <>
      {!hasOwnLayout && <Navbar />}
      <main className={hasOwnLayout ? '' : 'container'}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<PrivateRoute />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/beneficiarios" element={<Beneficiarios />} />
            <Route path="/beneficiarios/:id" element={<BeneficiarioDetalle />} />
            <Route path="/casos" element={<Casos />} />
            {/* /casos/:id queda abierta a todos los roles: CasoForm se muestra
                en modo solo-lectura para el Consultor. */}
            <Route path="/casos/:id" element={<CasoForm />} />
            <Route element={<ManagerRoute />}>
              <Route path="/beneficiarios/nuevo" element={<BeneficiarioForm />} />
              <Route path="/beneficiarios/registro-pdf" element={<RegistroPdf />} />
              <Route path="/beneficiarios/:id/editar" element={<BeneficiarioForm />} />
              <Route path="/casos/nuevo" element={<CasoForm />} />
            </Route>
            <Route path="/escuelas" element={<Escuelas />} />
            <Route path="/busqueda-avanzada" element={<BusquedaAvanzada />} />
            <Route path="/reportes" element={<ReportesOficiales />} />
            <Route path="/cambiar-password" element={<CambiarPassword />} />
            <Route element={<AdminRoute />}>
              <Route path="/auditoria" element={<AuditoriaForense />} />
              <Route path="/usuarios" element={<UsuariosRoles />} />
              <Route path="/admin/entregas" element={<CargaEntregas />} />
              {/* Sin enlace en el menú; la protección real está en el backend. */}
              <Route path="/admin/carga-padron" element={<CargaPadron />} />
            </Route>
          </Route>
          {/* Cualquier URL desconocida regresa al inicio en vez de una pantalla en blanco. */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}
