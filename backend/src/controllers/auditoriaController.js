import pool from '../db/database.js';
import { ACCIONES, HASH_INICIAL, calcularHash } from '../services/auditoria.js';

// Consulta de la bitácora (pantalla Auditoría Forense, solo Administrador). Es de
// solo lectura: la tabla `auditoria` no se puede modificar ni desde la API ni desde
// la base (triggers en db/auditoriaInmutable.sql).

const MAX_PAGINA = 100;
const MAX_EXPORTAR = 20000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function filtros(q) {
  const where = [];
  const params = [];
  const acciones = String(q.acciones || '').split(',').map((a) => a.trim().toUpperCase()).filter((a) => ACCIONES.includes(a));
  if (acciones.length) {
    where.push('a.accion IN (?)');
    params.push(acciones);
  }
  if (q.usuario && /^\d+$/.test(String(q.usuario))) {
    where.push('a.usuario_id = ?');
    params.push(Number(q.usuario));
  }
  if (q.tabla && /^[a-z_]{1,40}$/.test(String(q.tabla))) {
    where.push('a.tabla_afectada = ?');
    params.push(String(q.tabla));
  }
  if (q.registro) {
    where.push('a.registro_id = ?');
    params.push(String(q.registro).slice(0, 40));
  }
  if (FECHA.test(String(q.desde || ''))) {
    where.push('a.fecha >= ?');
    params.push(`${q.desde} 00:00:00`);
  }
  if (FECHA.test(String(q.hasta || ''))) {
    where.push('a.fecha <= ?');
    params.push(`${q.hasta} 23:59:59.999`);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const conDetalles = (fila) => ({ ...fila, detalles: fila.detalles ? JSON.parse(fila.detalles) : null });

// GET /api/auditoria?page=&pageSize=(n|todos)&acciones=ALTA,EDICION&usuario=&tabla=&registro=&desde=&hasta=
export async function listar(req, res) {
  const { sql, params } = filtros(req.query);
  const exportar = req.query.pageSize === 'todos';
  const pageSize = exportar ? MAX_EXPORTAR : Math.min(MAX_PAGINA, Math.max(1, Number(req.query.pageSize) || 10));
  const page = exportar ? 1 : Math.max(1, Number(req.query.page) || 1);

  const [[{ total }], [filas], [porAccion], [usuarios]] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS total FROM auditoria a ${sql}`, params).then(([r]) => r),
    pool.query(
      `SELECT a.id, a.usuario_id, u.nombre AS usuario_nombre, u.email AS usuario_email, u.rol AS usuario_rol,
              a.accion, a.tabla_afectada, a.registro_id, a.ip, a.detalles, a.fecha, a.hash_anterior, a.hash
         FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
         ${sql}
        ORDER BY a.id DESC
        LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    ),
    // Totales por acción de TODA la bitácora (las tarjetas de la pantalla).
    pool.query('SELECT accion, COUNT(*) AS n FROM auditoria GROUP BY accion'),
    // Usuarios con al menos un evento, para el filtro.
    pool.query(
      `SELECT u.id, u.nombre, u.email, u.rol FROM usuarios u
        WHERE EXISTS (SELECT 1 FROM auditoria a WHERE a.usuario_id = u.id) ORDER BY u.nombre`
    ),
  ]);

  res.json({
    total,
    page,
    pageSize,
    filas: filas.map(conDetalles),
    totales: Object.fromEntries(ACCIONES.map((a) => [a, Number(porAccion.find((p) => p.accion === a)?.n || 0)])),
    usuarios,
  });
}

// GET /api/auditoria/verificar — recorre la cadena completa y recalcula cada hash.
// Detecta filas alteradas, borradas o insertadas por fuera de la API.
export async function verificar(req, res) {
  const [filas] = await pool.query(
    `SELECT id, usuario_id, accion, tabla_afectada, registro_id, ip, detalles, fecha, hash_anterior, hash
       FROM auditoria ORDER BY id`
  );
  const [[cadena]] = await pool.query('SELECT ultimo_hash FROM auditoria_cadena WHERE id = 1');
  let anterior = HASH_INICIAL;
  for (const fila of filas) {
    if (fila.hash_anterior !== anterior) {
      return res.json({ integra: false, eventos: filas.length, rotoEn: fila.id, motivo: 'El evento no continúa la cadena: falta o se alteró el anterior.' });
    }
    if (calcularHash(fila) !== fila.hash) {
      return res.json({ integra: false, eventos: filas.length, rotoEn: fila.id, motivo: 'El contenido del evento no coincide con su hash.' });
    }
    anterior = fila.hash;
  }
  if (cadena && cadena.ultimo_hash !== anterior) {
    return res.json({ integra: false, eventos: filas.length, rotoEn: null, motivo: 'El último hash registrado no coincide con el último evento (se borraron eventos recientes).' });
  }
  res.json({ integra: true, eventos: filas.length, ultimoHash: anterior });
}
