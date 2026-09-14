import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const {
  MYSQL_HOST = 'localhost',
  MYSQL_PORT = '3306',
  MYSQL_USER = 'root',
  MYSQL_PASSWORD = '',
  MYSQL_DATABASE = 'dif_sistema',
} = process.env;

// Node's dual-stack (IPv6+IPv4) connect attempts surface as an AggregateError
// with an empty top-level .message — the actual reason lives in .errors[].
function errorDetail(err) {
  if (err instanceof AggregateError && err.errors?.length) {
    return err.errors.map((e) => e.message).join('; ');
  }
  return err.message || String(err);
}

// Connect without selecting a database first so we can create it on first run
// (a fresh MySQL server has no dif_sistema database yet).
try {
  const bootstrap = await mysql.createConnection({
    host: MYSQL_HOST,
    port: Number(MYSQL_PORT),
    user: MYSQL_USER,
    password: MYSQL_PASSWORD,
  });
  await bootstrap.query(
    `CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await bootstrap.end();
} catch (err) {
  console.error(
    `[dif] No se pudo conectar a MySQL en ${MYSQL_HOST}:${MYSQL_PORT} como "${MYSQL_USER}".\n` +
      '[dif] Verifique que el servidor MySQL esté en ejecución y que MYSQL_HOST/MYSQL_PORT/MYSQL_USER/' +
      'MYSQL_PASSWORD en backend/.env sean correctos.\n' +
      `[dif] Detalle: ${errorDetail(err)}`
  );
  process.exit(1);
}

const pool = mysql.createPool({
  host: MYSQL_HOST,
  port: Number(MYSQL_PORT),
  user: MYSQL_USER,
  password: MYSQL_PASSWORD,
  database: MYSQL_DATABASE,
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  // Return DATE/DATETIME columns as plain strings (e.g. "2026-02-16 08:42:00")
  // instead of JS Date objects, matching the ISO-ish text values SQLite used
  // to hand back — the frontend already does things like `.slice(0, 10)` on
  // these fields.
  dateStrings: true,
});

async function seedAdmin() {
  const [rows] = await pool.query('SELECT COUNT(*) AS n FROM usuarios');
  if (rows[0].n > 0) return;

  const email = process.env.ADMIN_EMAIL || 'admin@dif.local';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = await bcrypt.hash(password, 10);

  await pool.query('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)', [
    'Administrador',
    email,
    hash,
    'admin',
  ]);

  console.log(`[dif] Usuario administrador creado -> ${email} / ${password}`);
}

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      rol VARCHAR(50) NOT NULL DEFAULT 'trabajador_social',
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS beneficiarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(255) NOT NULL,
      apellido_paterno VARCHAR(255) NOT NULL,
      apellido_materno VARCHAR(255),
      curp VARCHAR(18) UNIQUE,
      fecha_nacimiento DATE,
      genero VARCHAR(20),
      telefono VARCHAR(20),
      direccion VARCHAR(255),
      municipio VARCHAR(255),
      estado_civil VARCHAR(50),
      nivel_socioeconomico VARCHAR(50),
      notas TEXT,
      escuela_cct VARCHAR(20),
      escuela_nombre VARCHAR(255),
      grado VARCHAR(10),
      grupo VARCHAR(10),
      peso DECIMAL(5,1),
      talla DECIMAL(5,1),
      tutor_nombre VARCHAR(255),
      tutor_curp VARCHAR(18),
      tutor_telefono VARCHAR(20),
      activo TINYINT(1) NOT NULL DEFAULT 1,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_beneficiarios_activo (activo),
      INDEX idx_beneficiarios_escuela_cct (escuela_cct)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS casos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      beneficiario_id INT NOT NULL,
      tipo_apoyo VARCHAR(255) NOT NULL,
      descripcion TEXT,
      estado VARCHAR(50) NOT NULL DEFAULT 'abierto',
      prioridad VARCHAR(50) NOT NULL DEFAULT 'media',
      responsable VARCHAR(255),
      fecha_apertura DATETIME DEFAULT CURRENT_TIMESTAMP,
      fecha_cierre DATETIME,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_casos_beneficiario FOREIGN KEY (beneficiario_id)
        REFERENCES beneficiarios(id) ON DELETE CASCADE,
      INDEX idx_casos_beneficiario (beneficiario_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notas_caso (
      id INT AUTO_INCREMENT PRIMARY KEY,
      caso_id INT NOT NULL,
      autor VARCHAR(255),
      nota TEXT NOT NULL,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_notas_caso FOREIGN KEY (caso_id)
        REFERENCES casos(id) ON DELETE CASCADE,
      INDEX idx_notas_caso (caso_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await seedAdmin();
} catch (err) {
  console.error(
    `[dif] Conectó a MySQL pero no se pudo preparar el esquema en "${MYSQL_DATABASE}".\n` +
      `[dif] Verifique que el usuario "${MYSQL_USER}" tenga permisos CREATE/ALTER sobre esa base de datos.\n` +
      `[dif] Detalle: ${errorDetail(err)}`
  );
  process.exit(1);
}

export default pool;
