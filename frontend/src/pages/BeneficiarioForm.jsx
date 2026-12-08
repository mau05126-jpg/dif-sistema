import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';
import { FichaBeneficiario } from '../components/FichaBeneficiario.jsx';

// /beneficiarios/nuevo y /beneficiarios/:id/editar ("Actualizar Datos" del expediente).
// Mismo flujo completo que el modal de Beneficiarios: la ficha con CURP, CCT, grado,
// grupo, turno (del plantel), peso, talla, domicilio y datos del tutor; guarda con
// POST /beneficiarios/registro-manual (alta, con cruce contra el padrón) o
// PUT /beneficiarios/:id/ficha (edición), que validan todo en el servidor.
export default function BeneficiarioForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [escuelas, setEscuelas] = useState([]);
  const [inicial, setInicial] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    client
      .get('/escuelas')
      .then((res) => setEscuelas(res.data))
      .catch(() => setEscuelas([]));
  }, []);

  useEffect(() => {
    if (!editing) return;
    client
      .get(`/beneficiarios/${id}`)
      .then((res) => setInicial(res.data))
      .catch((err) => setError(err.response?.status === 404 ? 'Beneficiario no encontrado.' : 'No se pudo cargar el beneficiario.'));
  }, [id, editing]);

  async function guardar(valores) {
    const { data } = editing
      ? await client.put(`/beneficiarios/${id}/ficha`, valores)
      : await client.post('/beneficiarios/registro-manual', valores);
    return data;
  }

  const terminar = useCallback(
    (resultado) => navigate(resultado?.beneficiario?.id ? `/beneficiarios/${resultado.beneficiario.id}` : editing ? `/beneficiarios/${id}` : '/beneficiarios'),
    [navigate, editing, id]
  );
  const cancelar = () => navigate(editing ? `/beneficiarios/${id}` : '/beneficiarios');

  const nombre = inicial ? [inicial.nombre, inicial.apellido_paterno, inicial.apellido_materno].filter(Boolean).join(' ') : '';

  return (
    <AppLayout>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-space-md">
        <nav className="flex flex-wrap items-center gap-space-sm">
          <Link
            to={editing ? `/beneficiarios/${id}` : '/beneficiarios'}
            className="inline-flex items-center gap-space-xs rounded bg-pure-white px-space-md py-space-sm font-label-md text-label-md text-primary-container shadow-sm transition-colors hover:bg-surface-container"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            <span>{editing ? 'Volver al expediente' : 'Volver al Padrón'}</span>
          </Link>
        </nav>

        <div className="overflow-hidden rounded-xl bg-pure-white shadow-sm">
          <div className="flex items-center gap-space-sm bg-primary-container p-space-md text-on-primary">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">{editing ? 'edit_note' : 'person_add'}</span>
            <div>
              <h1 className="font-headline-sm text-headline-sm leading-tight text-on-primary">
                {editing ? 'Actualizar datos del beneficiario' : 'Registrar nuevo beneficiario'}
              </h1>
              <p className="font-data-mono-sm text-data-mono-sm text-warm-sand">
                {editing && nombre ? nombre : 'Formato de Pre-registro y Registro • Sistema DIF'}
              </p>
            </div>
          </div>

          {error ? (
            <div className="m-space-lg rounded bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">{error}</div>
          ) : editing && !inicial ? (
            <div className="p-space-lg font-body-md text-body-md text-on-surface-variant">Cargando ficha…</div>
          ) : (
            <FichaBeneficiario
              key={inicial?.id || 'nuevo'}
              mode={editing ? 'edit' : 'create'}
              initial={inicial}
              escuelas={escuelas}
              onSave={guardar}
              onCancel={cancelar}
              onDone={terminar}
            />
          )}
        </div>
      </div>
    </AppLayout>
  );
}
