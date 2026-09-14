import 'dotenv/config';
import cors from 'cors';
import express from 'express';

import './db/database.js'; // conecta a MySQL, crea el esquema y siembra el usuario admin

import authRoutes from './routes/auth.js';
import beneficiariosRoutes from './routes/beneficiarios.js';
import casosRoutes from './routes/casos.js';
import dashboardRoutes from './routes/dashboard.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

const app = express();

app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api/beneficiarios', beneficiariosRoutes);
app.use('/api/casos', casosRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`[dif] API escuchando en http://localhost:${PORT}`);
});
