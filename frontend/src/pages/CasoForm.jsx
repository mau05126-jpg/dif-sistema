import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage } from '../utils/roles.js';

export default function CasoForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  // Consultor ve el caso y sus notas, pero sin poder modificarlos
  // (el backend responde 403 a PUT /casos/:id y POST /casos/:id/notas).
  const canWrite = canManage(user?.rol);

  const [beneficiarioId, setBeneficiarioId] = useState(searchParams.get('beneficiario_id') || '');
  const [beneficiarioLabel, setBeneficiarioLabel] = useState('');
  const [beneficiarioQuery, setBeneficiarioQuery] = useState('');
  const [sugerencias, setSugerencias] = useState([]);

  const [form, setForm] = useState({
    tipo_apoyo: '',
    descripcion: '',
    estado: 'abierto',
    prioridad: 'media',
    responsable: '',
  });
  const [notas, setNotas] = useState([]);
  const [nuevaNota, setNuevaNota] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (editing) {
      client.get(`/casos/${id}`).then((res) => {
        const { notas: n, ...rest } = res.data;
        setForm({
          tipo_apoyo: rest.tipo_apoyo,
          descripcion: rest.descripcion || '',
          estado: rest.estado,
          prioridad: rest.prioridad,
          responsable: rest.responsable || '',
        });
        setBeneficiarioId(rest.beneficiario_id);
        setBeneficiarioLabel(`${rest.beneficiario_nombre} ${rest.beneficiario_apellido}`);
        setNotas(n || []);
      });
    } else if (beneficiarioId) {
      client.get(`/beneficiarios/${beneficiarioId}`).then((res) => {
        setBeneficiarioLabel(`${res.data.nombre} ${res.data.apellido_paterno}`);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, editing]);

  useEffect(() => {
    if (editing || !beneficiarioQuery) {
      setSugerencias([]);
      return;
    }
    const t = setTimeout(() => {
      client.get('/beneficiarios', { params: { q: beneficiarioQuery } }).then((res) => setSugerencias(res.data));
    }, 250);
    return () => clearTimeout(t);
  }, [beneficiarioQuery, editing]);

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  function pickBeneficiario(b) {
    setBeneficiarioId(b.id);
    setBeneficiarioLabel(`${b.nombre} ${b.apellido_paterno}`);
    setBeneficiarioQuery('');
    setSugerencias([]);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!beneficiarioId) {
      setError('Selecciona un beneficiario');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await client.put(`/casos/${id}`, form);
        navigate(`/casos/${id}`);
      } else {
        const { data } = await client.post('/casos', { ...form, beneficiario_id: beneficiarioId });
        navigate(`/casos/${data.id}`);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo guardar el caso');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddNota(e) {
    e.preventDefault();
    if (!nuevaNota.trim()) return;
    const { data } = await client.post(`/casos/${id}/notas`, { nota: nuevaNota });
    setNotas((n) => [data, ...n]);
    setNuevaNota('');
  }

  return (
    <div>
      <h1>{editing ? 'Caso' : 'Nuevo caso'}</h1>
      {!canWrite && <div className="alert alert-info">Modo consulta: su rol no permite modificar este caso.</div>}
      {error && <div className="alert alert-error">{error}</div>}

      <form className="card" onSubmit={handleSubmit}>
        <fieldset className="form-grid" disabled={!canWrite}>
          <label className="span-2">
            Beneficiario *
            {editing ? (
              <input value={beneficiarioLabel} disabled />
            ) : beneficiarioId ? (
              <div className="picked-item">
                <span>{beneficiarioLabel}</span>
                <button
                  type="button"
                  className="link-danger"
                  onClick={() => {
                    setBeneficiarioId('');
                    setBeneficiarioLabel('');
                  }}
                >
                  Cambiar
                </button>
              </div>
            ) : (
              <>
                <input
                  placeholder="Buscar beneficiario por nombre..."
                  value={beneficiarioQuery}
                  onChange={(e) => setBeneficiarioQuery(e.target.value)}
                />
                {sugerencias.length > 0 && (
                  <ul className="suggestions">
                    {sugerencias.map((b) => (
                      <li key={b.id} onClick={() => pickBeneficiario(b)}>
                        {b.nombre} {b.apellido_paterno} {b.apellido_materno}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </label>

          <label>
            Tipo de apoyo *
            <select value={form.tipo_apoyo} onChange={set('tipo_apoyo')} required>
              <option value="">Seleccionar...</option>
              <option value="alimentario">Alimentario</option>
              <option value="medico">Medico</option>
              <option value="psicologico">Psicologico</option>
              <option value="legal">Legal</option>
              <option value="economico">Economico</option>
              <option value="educativo">Educativo</option>
              <option value="otro">Otro</option>
            </select>
          </label>
          <label>
            Responsable
            <input value={form.responsable} onChange={set('responsable')} />
          </label>
          <label>
            Estado
            <select value={form.estado} onChange={set('estado')}>
              <option value="abierto">Abierto</option>
              <option value="en_proceso">En proceso</option>
              <option value="cerrado">Cerrado</option>
            </select>
          </label>
          <label>
            Prioridad
            <select value={form.prioridad} onChange={set('prioridad')}>
              <option value="baja">Baja</option>
              <option value="media">Media</option>
              <option value="alta">Alta</option>
            </select>
          </label>
          <label className="span-2">
            Descripcion
            <textarea rows={3} value={form.descripcion} onChange={set('descripcion')} />
          </label>
        </fieldset>

        <div className="form-actions">
          <button type="button" className="btn" onClick={() => navigate(-1)}>
            {canWrite ? 'Cancelar' : 'Regresar'}
          </button>
          {canWrite && (
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Guardando...' : 'Guardar'}
            </button>
          )}
        </div>
      </form>

      {editing && (
        <div className="card">
          <h2>Seguimiento</h2>
          {canWrite && (
            <form className="note-form" onSubmit={handleAddNota}>
              <textarea
                rows={2}
                placeholder="Agregar nota de seguimiento..."
                value={nuevaNota}
                onChange={(e) => setNuevaNota(e.target.value)}
              />
              <button className="btn btn-primary" type="submit">
                Agregar nota
              </button>
            </form>
          )}
          <ul className="simple-list">
            {notas.length === 0 && <li className="muted">Sin notas de seguimiento</li>}
            {notas.map((n) => (
              <li key={n.id} className="note-item">
                <p>{n.nota}</p>
                <span className="muted small">{n.creado_en}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
