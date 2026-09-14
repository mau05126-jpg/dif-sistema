import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client.js';

export default function Casos() {
  const [rows, setRows] = useState([]);
  const [estado, setEstado] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    client
      .get('/casos', { params: estado ? { estado } : {} })
      .then((res) => setRows(res.data))
      .finally(() => setLoading(false));
  }, [estado]);

  return (
    <div>
      <div className="page-header">
        <h1>Casos</h1>
      </div>

      <div className="search-bar">
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Todos los estados</option>
          <option value="abierto">Abierto</option>
          <option value="en_proceso">En proceso</option>
          <option value="cerrado">Cerrado</option>
        </select>
      </div>

      <div className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Beneficiario</th>
              <th>Tipo de apoyo</th>
              <th>Estado</th>
              <th>Prioridad</th>
              <th>Responsable</th>
              <th>Abierto</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6}>Cargando...</td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  No hay casos registrados
                </td>
              </tr>
            )}
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link to={`/casos/${c.id}`}>
                    {c.beneficiario_nombre} {c.beneficiario_apellido}
                  </Link>
                </td>
                <td>{c.tipo_apoyo}</td>
                <td>
                  <span className={`badge badge-${c.estado}`}>{c.estado}</span>
                </td>
                <td>{c.prioridad}</td>
                <td>{c.responsable || '—'}</td>
                <td>{c.fecha_apertura?.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
