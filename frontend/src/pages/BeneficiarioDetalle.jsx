import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import client from '../api/client.js';

export default function BeneficiarioDetalle() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [beneficiario, setBeneficiario] = useState(null);
  const [casos, setCasos] = useState([]);
  const [error, setError] = useState('');

  async function load() {
    try {
      const [b, c] = await Promise.all([
        client.get(`/beneficiarios/${id}`),
        client.get(`/beneficiarios/${id}/casos`),
      ]);
      setBeneficiario(b.data);
      setCasos(c.data);
    } catch {
      setError('No se pudo cargar la informacion del beneficiario');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function handleDelete() {
    if (!window.confirm('¿Dar de baja a este beneficiario?')) return;
    await client.delete(`/beneficiarios/${id}`);
    navigate('/beneficiarios');
  }

  if (error) return <div className="alert alert-error">{error}</div>;
  if (!beneficiario) return <p>Cargando...</p>;

  return (
    <div>
      <div className="page-header">
        <h1>
          {beneficiario.nombre} {beneficiario.apellido_paterno} {beneficiario.apellido_materno}
        </h1>
        <div className="row-actions">
          <Link to={`/beneficiarios/${id}/editar`} className="btn">
            Editar
          </Link>
          <button className="btn btn-danger" onClick={handleDelete}>
            Dar de baja
          </button>
        </div>
      </div>

      <div className="card detail-grid">
        <div>
          <span className="muted">CURP</span>
          <p>{beneficiario.curp || '—'}</p>
        </div>
        <div>
          <span className="muted">Fecha de nacimiento</span>
          <p>{beneficiario.fecha_nacimiento || '—'}</p>
        </div>
        <div>
          <span className="muted">Genero</span>
          <p>{beneficiario.genero || '—'}</p>
        </div>
        <div>
          <span className="muted">Telefono</span>
          <p>{beneficiario.telefono || '—'}</p>
        </div>
        <div>
          <span className="muted">Municipio</span>
          <p>{beneficiario.municipio || '—'}</p>
        </div>
        <div>
          <span className="muted">Estado civil</span>
          <p>{beneficiario.estado_civil || '—'}</p>
        </div>
        <div>
          <span className="muted">Nivel socioeconomico</span>
          <p>{beneficiario.nivel_socioeconomico || '—'}</p>
        </div>
        <div className="span-2">
          <span className="muted">Direccion</span>
          <p>{beneficiario.direccion || '—'}</p>
        </div>
        {beneficiario.notas && (
          <div className="span-2">
            <span className="muted">Notas</span>
            <p>{beneficiario.notas}</p>
          </div>
        )}
      </div>

      <div className="page-header">
        <h2>Casos</h2>
        <Link to={`/casos/nuevo?beneficiario_id=${id}`} className="btn btn-primary">
          + Nuevo caso
        </Link>
      </div>

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Tipo de apoyo</th>
              <th>Estado</th>
              <th>Prioridad</th>
              <th>Abierto</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {casos.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  Sin casos registrados
                </td>
              </tr>
            )}
            {casos.map((c) => (
              <tr key={c.id}>
                <td>{c.tipo_apoyo}</td>
                <td>
                  <span className={`badge badge-${c.estado}`}>{c.estado}</span>
                </td>
                <td>{c.prioridad}</td>
                <td>{c.fecha_apertura?.slice(0, 10)}</td>
                <td>
                  <Link to={`/casos/${c.id}`}>Ver</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
