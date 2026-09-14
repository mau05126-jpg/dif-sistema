import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import client from '../api/client.js';

const empty = {
  nombre: '',
  apellido_paterno: '',
  apellido_materno: '',
  curp: '',
  fecha_nacimiento: '',
  genero: '',
  telefono: '',
  direccion: '',
  municipio: '',
  estado_civil: '',
  nivel_socioeconomico: '',
  notas: '',
};

export default function BeneficiarioForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (editing) {
      client.get(`/beneficiarios/${id}`).then((res) => setForm({ ...empty, ...res.data }));
    }
  }, [id, editing]);

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (editing) {
        await client.put(`/beneficiarios/${id}`, form);
        navigate(`/beneficiarios/${id}`);
      } else {
        const { data } = await client.post('/beneficiarios', form);
        navigate(`/beneficiarios/${data.id}`);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo guardar el beneficiario');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h1>{editing ? 'Editar beneficiario' : 'Nuevo beneficiario'}</h1>
      {error && <div className="alert alert-error">{error}</div>}
      <form className="card form-grid" onSubmit={handleSubmit}>
        <label>
          Nombre(s) *
          <input value={form.nombre} onChange={set('nombre')} required />
        </label>
        <label>
          Apellido paterno *
          <input value={form.apellido_paterno} onChange={set('apellido_paterno')} required />
        </label>
        <label>
          Apellido materno
          <input value={form.apellido_materno || ''} onChange={set('apellido_materno')} />
        </label>
        <label>
          CURP
          <input
            value={form.curp || ''}
            onChange={set('curp')}
            maxLength={18}
            style={{ textTransform: 'uppercase' }}
          />
        </label>
        <label>
          Fecha de nacimiento
          <input type="date" value={form.fecha_nacimiento || ''} onChange={set('fecha_nacimiento')} />
        </label>
        <label>
          Genero
          <select value={form.genero || ''} onChange={set('genero')}>
            <option value="">Seleccionar...</option>
            <option value="femenino">Femenino</option>
            <option value="masculino">Masculino</option>
            <option value="otro">Otro</option>
          </select>
        </label>
        <label>
          Telefono
          <input value={form.telefono || ''} onChange={set('telefono')} />
        </label>
        <label>
          Municipio
          <input value={form.municipio || ''} onChange={set('municipio')} />
        </label>
        <label className="span-2">
          Direccion
          <input value={form.direccion || ''} onChange={set('direccion')} />
        </label>
        <label>
          Estado civil
          <select value={form.estado_civil || ''} onChange={set('estado_civil')}>
            <option value="">Seleccionar...</option>
            <option value="soltero">Soltero(a)</option>
            <option value="casado">Casado(a)</option>
            <option value="union_libre">Union libre</option>
            <option value="divorciado">Divorciado(a)</option>
            <option value="viudo">Viudo(a)</option>
          </select>
        </label>
        <label>
          Nivel socioeconomico
          <select value={form.nivel_socioeconomico || ''} onChange={set('nivel_socioeconomico')}>
            <option value="">Seleccionar...</option>
            <option value="vulnerable">Vulnerable</option>
            <option value="bajo">Bajo</option>
            <option value="medio">Medio</option>
            <option value="alto">Alto</option>
          </select>
        </label>
        <label className="span-2">
          Notas
          <textarea rows={3} value={form.notas || ''} onChange={set('notas')} />
        </label>

        <div className="form-actions span-2">
          <button type="button" className="btn" onClick={() => navigate(-1)}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  );
}
