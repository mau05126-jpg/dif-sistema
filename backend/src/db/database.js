import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'dif.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    rol TEXT NOT NULL DEFAULT 'trabajador_social',
    creado_en TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS beneficiarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    apellido_paterno TEXT NOT NULL,
    apellido_materno TEXT,
    curp TEXT UNIQUE,
    fecha_nacimiento TEXT,
    genero TEXT,
    telefono TEXT,
    direccion TEXT,
    municipio TEXT,
    estado_civil TEXT,
    nivel_socioeconomico TEXT,
    notas TEXT,
    activo INTEGER NOT NULL DEFAULT 1,
    creado_en TEXT DEFAULT (datetime('now')),
    actualizado_en TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS casos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    beneficiario_id INTEGER NOT NULL REFERENCES beneficiarios(id) ON DELETE CASCADE,
    tipo_apoyo TEXT NOT NULL,
    descripcion TEXT,
    estado TEXT NOT NULL DEFAULT 'abierto',
    prioridad TEXT NOT NULL DEFAULT 'media',
    responsable TEXT,
    fecha_apertura TEXT DEFAULT (datetime('now')),
    fecha_cierre TEXT,
    creado_en TEXT DEFAULT (datetime('now')),
    actualizado_en TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notas_caso (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    caso_id INTEGER NOT NULL REFERENCES casos(id) ON DELETE CASCADE,
    autor TEXT,
    nota TEXT NOT NULL,
    creado_en TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_casos_beneficiario ON casos(beneficiario_id);
  CREATE INDEX IF NOT EXISTS idx_notas_caso ON notas_caso(caso_id);
`);

/**
 * Adds a column to an existing table if it isn't already there. SQLite has no
 * "ADD COLUMN IF NOT EXISTS", so this checks PRAGMA table_info first, which
 * also makes it safe to run on every boot (idempotent) as the schema grows.
 */
function ensureColumn(table, column, definition) {
  const existing = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!existing.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// School-program fields (Programa de Desayunos Escolares): added so the
// Beneficiarios registry can carry CCT/grade/tutor data end-to-end.
ensureColumn('beneficiarios', 'escuela_cct', 'TEXT');
ensureColumn('beneficiarios', 'escuela_nombre', 'TEXT');
ensureColumn('beneficiarios', 'grado', 'TEXT');
ensureColumn('beneficiarios', 'grupo', 'TEXT');
ensureColumn('beneficiarios', 'tutor_legal', 'TEXT');

function seedAdmin() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get();
  if (n > 0) return;

  const email = process.env.ADMIN_EMAIL || 'admin@dif.local';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = bcrypt.hashSync(password, 10);

  db.prepare(
    'INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)'
  ).run('Administrador', email, hash, 'admin');

  console.log(`[dif] Usuario administrador creado -> ${email} / ${password}`);
}

seedAdmin();

export default db;
