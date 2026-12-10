import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import PrivateRoute from './components/PrivateRoute.jsx';
import AdminRoute from './components/AdminRoute.jsx';
import ManagerRoute from './components/ManagerRoute.jsx';
import Login from './pages/Login.jsx';
import CambiarPassword from './pages/CambiarPassword.jsx';
import { useAuth } from './context/AuthContext.jsx';

// Cada pantalla se descarga solo cuando se visita (división del bundle por ruta).
// Login y CambiarPassword van en el paquete inicial: se necesitan antes que el resto.
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Beneficiarios = lazy(() => import('./pages/Beneficiarios.jsx'));
const BeneficiarioForm = lazy(() => import('./pages/BeneficiarioForm.jsx'));
const BeneficiarioDetalle = lazy(() => import('./pages/BeneficiarioDetalle.jsx'));
const Casos = lazy(() => import('./pages/Casos.jsx'));
const CasoForm = lazy(() => import('./pages/CasoForm.jsx'));
const Escuelas = lazy(() => import('./pages/Escuelas.jsx'));
const BusquedaAvanzada = lazy(() => import('./pages/BusquedaAvanzada.jsx'));
const ReportesOficiales = lazy(() => import('./pages/ReportesOficiales.jsx'));
const AuditoriaForense = lazy(() => import('./pages/AuditoriaForense.jsx'));
const UsuariosRoles = lazy(() => import('./pages/UsuariosRoles.jsx'));
const CargaPadron = lazy(() => import('./pages/CargaPadron.jsx'));
const CargaEntregas = lazy(() => import('./pages/CargaEntregas.jsx'));
const RegistroPdf = lazy(() => import('./pages/RegistroPdf.jsx'));

const Cargando = () => (
  <div className="flex min-h-[40vh] items-center justify-center text-on-surface-variant" role="status">
    Cargando…
  </div>
);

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

// Todas las pantallas de beneficiarios (expediente, Registro por PDF, nuevo y
// editar con la ficha completa) usan AppLayout.
const BENEFICIARIOS_RE = /^\/beneficiarios\//;

export default function App() {
  const location = useLocation();
  const { user } = useAuth();

  // Contraseña temporal pendiente: ninguna otra pantalla hasta reemplazarla.
  if (user?.debeCambiarPassword && location.pathname !== '/login') return <CambiarPassword obligatorio />;

  const hasOwnLayout =
    SELF_LAYOUT_PATHS.has(location.pathname) || BENEFICIARIOS_RE.test(location.pathname);

  return (
    <>
      {!hasOwnLayout && <Navbar />}
      <main className={hasOwnLayout ? '' : 'container'}>
        <Suspense fallback={<Cargando />}>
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
        </Suspense>
      </main>
    </>
  );
}
