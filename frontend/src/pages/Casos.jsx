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

      <div className="card overflow-x-auto">
        <table className="table tabla-tarjetas">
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
                <td data-label="Beneficiario">
                  <Link to={`/casos/${c.id}`} className="inline-flex min-h-[44px] items-center lg:min-h-0">
                    {c.beneficiario_nombre} {c.beneficiario_apellido}
                  </Link>
                </td>
                <td data-label="Tipo de apoyo">{c.tipo_apoyo}</td>
                <td data-label="Estado">
                  <span className={`badge badge-${c.estado}`}>{c.estado}</span>
                </td>
                <td data-label="Prioridad">{c.prioridad}</td>
                <td data-label="Responsable">{c.responsable || '—'}</td>
                <td data-label="Abierto">{c.fecha_apertura?.slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
