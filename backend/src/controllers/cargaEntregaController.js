import { unlink } from 'node:fs/promises';
import { actorDe } from '../services/auditoria.js';
import { analizar, aplicar, descartar, historial, obtener, vistaPublica } from '../services/cargaEntrega.js';

// Carga de entregas sucesivas del padrón (solo Administrador): analizar → revisar → aplicar.
// Las reglas de protección están en services/cargaEntrega.js.

// POST /api/admin/entregas/analisis (multipart, campo "archivo") → vista previa; no escribe nada.
export async function crearAnalisis(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Adjunte el libro de Excel de la entrega (.xlsx o .xlsm)' });
  try {
    const plan = await analizar({ ruta: req.file.path, archivo: req.file.originalname, actor: actorDe(req), usuario: req.user.email });
    res.status(201).json(plan);
  } finally {
    await unlink(req.file.path).catch(() => {}); // el archivo temporal nunca se conserva
  }
}

// GET /api/admin/entregas/analisis/:id
export function verAnalisis(req, res) {
  const plan = obtener(req.params.id);
  if (!plan) return res.status(404).json({ error: 'El análisis no existe o expiró. Vuelva a analizar el archivo.' });
  res.json(vistaPublica(plan));
}

// POST /api/admin/entregas/analisis/:id/aplicar
export async function aplicarAnalisis(req, res) {
  res.json(await aplicar(req.params.id, actorDe(req)));
}

// DELETE /api/admin/entregas/analisis/:id
export function descartarAnalisis(req, res) {
  descartar(req.params.id);
  res.status(204).end();
}

// GET /api/admin/entregas[?pruebas=1] → historial de cargas
export async function listarCargas(req, res) {
  res.json(await historial({ incluirPruebas: req.query.pruebas === '1' }));
}
