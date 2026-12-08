import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';

import { ES_PRODUCCION } from './utils/config.js'; // valida JWT_SECRET antes de todo
import './db/database.js'; // conecta a MySQL, crea el esquema y siembra el usuario admin

import authRoutes from './routes/auth.js';
import beneficiariosRoutes from './routes/beneficiarios.js';
import casosRoutes from './routes/casos.js';
import dashboardRoutes from './routes/dashboard.js';
import escuelasRoutes from './routes/escuelas.js';
import documentosRoutes from './routes/documentos.js';
import importPadronRoutes from './routes/importPadron.js';
import reportesRoutes from './routes/reportes.js';
import auditoriaRoutes from './routes/auditoria.js';
import usuariosRoutes from './routes/usuarios.js';
import cargaEntregaRoutes from './routes/cargaEntrega.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { precalentarOcr } from './services/ocrPdf.js';

const app = express();

// Detrás de un proxy inverso (Nginx, Hostinger) para que el límite de intentos vea
// la IP real del cliente: TRUST_PROXY=1 (número de proxies delante de la API).
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// Cabeceras de seguridad. La API solo devuelve JSON y archivos (el visor los carga
// como blob:), así que la CSP corresponde al servidor que entregue el frontend.
app.use(helmet({ contentSecurityPolicy: false }));

// CORS: solo los orígenes de CORS_ORIGIN (separados por coma). Sin la variable, en
// desarrollo no hace falta (Vite hace proxy de /api en el mismo origen) y en
// producción se rechazan las peticiones de otros dominios.
const origenes = (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: origenes.length ? origenes : !ES_PRODUCCION && ['http://localhost:5173'] }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api/beneficiarios', beneficiariosRoutes);
app.use('/api/casos', casosRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/escuelas', escuelasRoutes);
app.use('/api/documentos', documentosRoutes);
app.use('/api/admin/carga-padron', importPadronRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/admin/entregas', cargaEntregaRoutes);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 4000;

// Con `node --watch` (npm run dev) el proceso nuevo puede arrancar antes de que el
// anterior libere el puerto: en vez de terminar con EADDRINUSE (y dejar la API caída
// hasta el siguiente cambio de archivo), se reintenta durante unos segundos.
const REINTENTOS_PUERTO = 10;
function escuchar(intento = 1) {
  const servidor = app.listen(PORT, () => {
    console.log(`[dif] API escuchando en http://localhost:${PORT}`);
    precalentarOcr(); // en segundo plano: no retrasa el arranque
  });
  servidor.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && intento < REINTENTOS_PUERTO) {
      console.warn(`[dif] Puerto ${PORT} ocupado; reintento ${intento}/${REINTENTOS_PUERTO - 1} en 1 s…`);
      setTimeout(() => escuchar(intento + 1), 1000);
      return;
    }
    throw err;
  });
}
escuchar();
