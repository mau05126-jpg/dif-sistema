import { Route, Routes, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar.jsx';
import PrivateRoute from './components/PrivateRoute.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Beneficiarios from './pages/Beneficiarios.jsx';
import BeneficiarioForm from './pages/BeneficiarioForm.jsx';
import BeneficiarioDetalle from './pages/BeneficiarioDetalle.jsx';
import Casos from './pages/Casos.jsx';
import CasoForm from './pages/CasoForm.jsx';

// Dashboard and Beneficiarios ship their own sidebar/topbar chrome (AppLayout),
// so the classic top Navbar is only rendered for the pages that still use it.
const SELF_LAYOUT_PATHS = new Set(['/', '/beneficiarios']);

export default function App() {
  const location = useLocation();
  const hasOwnLayout = SELF_LAYOUT_PATHS.has(location.pathname);

  return (
    <>
      {!hasOwnLayout && <Navbar />}
      <main className={hasOwnLayout ? '' : 'container'}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<PrivateRoute />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/beneficiarios" element={<Beneficiarios />} />
            <Route path="/beneficiarios/nuevo" element={<BeneficiarioForm />} />
            <Route path="/beneficiarios/:id" element={<BeneficiarioDetalle />} />
            <Route path="/beneficiarios/:id/editar" element={<BeneficiarioForm />} />
            <Route path="/casos" element={<Casos />} />
            <Route path="/casos/nuevo" element={<CasoForm />} />
            <Route path="/casos/:id" element={<CasoForm />} />
          </Route>
        </Routes>
      </main>
    </>
  );
}
