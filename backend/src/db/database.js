import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { ES_PRODUCCION } from '../utils/config.js';
import { cifrarBeneficiario, descifrar, estaCifrado } from '../utils/cifrado.js';
import { ESTADOS, recalcularEstados, vigilarCicloEscolar } from '../services/estadoRegistro.js';
import { ADMIN_DEMO, ROLES_DEMO } from './cuentasDemo.js';

const SQL_ESTADOS = ESTADOS.map((e) => `'${e}'`).join(', ');

const {
  MYSQL_HOST = 'localhost',
  MYSQL_PORT = '3306',
  MYSQL_USER = 'root',
  MYSQL_PASSWORD = '',
  MYSQL_DATABASE = 'dif_sistema',
  MYSQL_TIMEZONE: ZONA_HORARIA = '-06:00',
} = process.env;

// mysql2 3.27+ no pide la clave pública de MySQL salvo permiso explícito. Sin ella, tras
// reiniciar MySQL (caché de autenticación vacía) la API no puede conectarse. Se permite
// solo si MySQL está en este mismo servidor: la conexión no sale a la red.
const allowPublicKeyRetrieval = ['127.0.0.1', 'localhost', '::1'].includes(MYSQL_HOST);

function errorDetail(err) {
  if (err instanceof AggregateError && err.errors?.length) {
    return err.errors.map((e) => e.message).join('; ');
  }
  return err.message || String(err);
}


try {
  const bootstrap = await mysql.createConnection({
    host: MYSQL_HOST,
    port: Number(MYSQL_PORT),
    user: MYSQL_USER,
    password: MYSQL_PASSWORD,
    allowPublicKeyRetrieval,
  });
  try {
    await bootstrap.query(
      `CREATE DATABASE IF NOT EXISTS \`${MYSQL_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } catch (err) {
    // Un usuario de privilegios mínimos (solo sobre MYSQL_DATABASE) no tiene el
    // permiso global CREATE: la base ya debe existir y se usa tal cual.
    if (err.code !== 'ER_DBACCESS_DENIED_ERROR') throw err;
  } finally {
    await bootstrap.end();
  }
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
  allowPublicKeyRetrieval,
  database: MYSQL_DATABASE,
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  // Return DATE/DATETIME columns as plain strings (e.g. "2026-02-16 08:42:00")
  // instead of JS Date objects, matching the ISO-ish text values SQLite used
  // to hand back — the frontend already does things like `.slice(0, 10)` on
  // these fields.
  dateStrings: true,
  timezone: ZONA_HORARIA,
});

// Hora local del DIF (Estado de México, UTC-6 sin horario de verano desde 2022) en
// cada conexión: NOW() y los DEFAULT CURRENT_TIMESTAMP de creado_en/actualizado_en
// quedan en la misma hora que la bitácora y los reportes (fechaLocal), aunque el
// servidor MySQL corra en UTC. Se ejecuta antes que cualquier consulta de la conexión.
pool.on('connection', (conexion) => {
  conexion.query('SET time_zone = ?', [ZONA_HORARIA]);
});

// Migración mínima e idempotente: agrega una columna solo si todavía no existe.
async function asegurarColumna(tabla, columna, definicion) {
  const [rows] = await pool.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [tabla, columna]
  );
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE \`${tabla}\` ADD COLUMN \`${columna}\` ${definicion}`);
    console.log(`[dif] Columna ${tabla}.${columna} agregada`);
  }
}

// Migración idempotente de documentos.ciclo_escolar para bases ya existentes:
//   1. agrega la columna como NULL,
//   2. rellena los documentos existentes con el ciclo de su fecha de carga
//      (agosto–julio, misma regla que utils/cicloEscolar.js),
//   3. la vuelve NOT NULL y agrega la restricción de formato y el índice.
// Cada paso revisa information_schema, así que correrla de nuevo no cambia nada.
async function migrarCicloEscolar() {
  await asegurarColumna('documentos', 'ciclo_escolar', 'VARCHAR(9) NULL AFTER categoria');

  const [relleno] = await pool.query(`
    UPDATE documentos
       SET ciclo_escolar = IF(MONTH(COALESCE(creado_en, NOW())) >= 8,
                              CONCAT(YEAR(COALESCE(creado_en, NOW())), '-', YEAR(COALESCE(creado_en, NOW())) + 1),
                              CONCAT(YEAR(COALESCE(creado_en, NOW())) - 1, '-', YEAR(COALESCE(creado_en, NOW()))))
     WHERE ciclo_escolar IS NULL`);
  if (relleno.affectedRows) console.log(`[dif] ciclo_escolar asignado a ${relleno.affectedRows} documento(s) existente(s)`);

  const [[columna]] = await pool.query(
    `SELECT IS_NULLABLE FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documentos' AND COLUMN_NAME = 'ciclo_escolar'`
  );
  if (columna.IS_NULLABLE === 'YES') {
    await pool.query('ALTER TABLE documentos MODIFY ciclo_escolar VARCHAR(9) NOT NULL');
    console.log('[dif] documentos.ciclo_escolar ahora es NOT NULL');
  }

  const [restriccion] = await pool.query(
    `SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documentos' AND CONSTRAINT_NAME = 'chk_documentos_ciclo'`
  );
  if (!restriccion.length) {
    await pool.query("ALTER TABLE documentos ADD CONSTRAINT chk_documentos_ciclo CHECK (ciclo_escolar REGEXP '^[0-9]{4}-[0-9]{4}$')");
    console.log('[dif] Restricción chk_documentos_ciclo agregada');
  }

  const [indice] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documentos' AND INDEX_NAME = 'idx_documentos_ciclo'`
  );
  if (!indice.length) {
    await pool.query('ALTER TABLE documentos ADD INDEX idx_documentos_ciclo (beneficiario_id, ciclo_escolar, categoria, activo)');
    console.log('[dif] Índice idx_documentos_ciclo agregado');
  }
}

// Ruta de distribución del plantel (filtro territorial del cronograma, Oct S3).
// Idempotente: agrega la columna (opcional, se captura en Escuelas) y su índice
// solo si faltan. Las cargas del padrón no la tocan: no viene en el Excel del DIFEM.
async function migrarRutaEscuelas() {
  await asegurarColumna('escuelas', 'ruta', 'VARCHAR(50) NULL AFTER localidad');
  if (!(await existe('indice', 'escuelas', 'idx_escuelas_ruta'))) {
    await pool.query('ALTER TABLE escuelas ADD INDEX idx_escuelas_ruta (ruta)');
    console.log('[dif] Índice idx_escuelas_ruta agregado');
  }
}

async function existe(tipo, tabla, nombre) {
  const consultas = {
    indice: 'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
    restriccion: 'SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?',
    trigger: 'SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ? AND TRIGGER_NAME = ?',
  };
  const [rows] = await pool.query(consultas[tipo], [tabla, nombre]);
  return rows.length > 0;
}

// Cifrado en reposo de beneficiarios (utils/cifrado.js), idempotente, para bases
// creadas cuando la CURP y los datos del tutor se guardaban en claro:
//   1. agrega los índices de búsqueda curp_hash (HMAC-SHA-256) y curp_base_hash
//      (los 16 primeros caracteres, para el cruce por homoclave del padrón);
//   2. ensancha las columnas cifradas (el texto cifrado ocupa más que el claro);
//   3. cifra por lotes, cada uno en su transacción, las filas que sigan en claro;
//   4. mueve la unicidad de `curp` (ya no comparable: cada cifrado es distinto) a curp_hash.
// Una fila ya cifrada (prefijo "v1:") no se vuelve a tocar.
async function migrarCifradoBeneficiarios() {
  await asegurarColumna('beneficiarios', 'curp_hash', 'CHAR(64) NULL AFTER curp');
  await asegurarColumna('beneficiarios', 'curp_base_hash', 'CHAR(64) NULL AFTER curp_hash');

  const [[{ ancho }]] = await pool.query(
    `SELECT CHARACTER_MAXIMUM_LENGTH AS ancho FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'beneficiarios' AND COLUMN_NAME = 'curp'`
  );
  if (ancho < 80) {
    await pool.query(
      `ALTER TABLE beneficiarios MODIFY curp VARCHAR(80) NULL, MODIFY tutor_curp VARCHAR(80) NULL,
         MODIFY tutor_telefono VARCHAR(80) NULL, MODIFY tutor_nombre VARCHAR(1400) NULL`
    );
    console.log('[dif] Columnas cifradas de beneficiarios ensanchadas');
  }

  const PENDIENTE = `(curp IS NOT NULL AND (curp NOT LIKE 'v1:%' OR curp_hash IS NULL))
     OR (tutor_nombre IS NOT NULL AND tutor_nombre NOT LIKE 'v1:%')
     OR (tutor_curp IS NOT NULL AND tutor_curp NOT LIKE 'v1:%')
     OR (tutor_telefono IS NOT NULL AND tutor_telefono NOT LIKE 'v1:%')`;
  let cifradas = 0;
  for (;;) {
    const [filas] = await pool.query(
      `SELECT id, curp, curp_hash, tutor_nombre, tutor_curp, tutor_telefono FROM beneficiarios WHERE ${PENDIENTE} LIMIT 500`
    );
    if (!filas.length) break;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const f of filas) {
        const enClaro = {};
        for (const campo of ['curp', 'tutor_nombre', 'tutor_curp', 'tutor_telefono']) {
          if (f[campo] !== null && !estaCifrado(f[campo])) enClaro[campo] = f[campo];
        }
        // CURP ya cifrada pero sin índice: se descifra solo para calcularlo.
        if (!('curp' in enClaro) && f.curp !== null && !f.curp_hash) enClaro.curp = descifrar(f.curp);
        const cambios = cifrarBeneficiario(enClaro);
        const columnas = Object.keys(cambios);
        await conn.query(`UPDATE beneficiarios SET ${columnas.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
          ...columnas.map((c) => cambios[c]),
          f.id,
        ]);
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    cifradas += filas.length;
  }
  if (cifradas) console.log(`[dif] Cifrado en reposo aplicado a ${cifradas} beneficiario(s)`);

  if (!(await existe('indice', 'beneficiarios', 'uq_beneficiarios_curp_hash'))) {
    await pool.query('ALTER TABLE beneficiarios ADD UNIQUE KEY uq_beneficiarios_curp_hash (curp_hash)');
    console.log('[dif] Unicidad de la CURP movida a beneficiarios.curp_hash');
  }
  if (!(await existe('indice', 'beneficiarios', 'idx_beneficiarios_curp_base'))) {
    await pool.query('ALTER TABLE beneficiarios ADD INDEX idx_beneficiarios_curp_base (curp_base_hash)');
  }
  // El UNIQUE original de `curp` (creado como "curp UNIQUE": índice llamado `curp`).
  if (await existe('indice', 'beneficiarios', 'curp')) {
    await pool.query('ALTER TABLE beneficiarios DROP INDEX curp');
  }
}

// Integridad referencial beneficiarios.escuela_cct → escuelas.cct (3FN):
// ON UPDATE CASCADE (si cambia la clave del plantel, sus alumnos la siguen) y
// ON DELETE RESTRICT (no se puede borrar un plantel con alumnos registrados).
// Antes se normaliza '' a NULL; si quedaran claves sin plantel en el catálogo,
// la llave no se crea y se avisa (crearla fallaría y dejaría la API sin arrancar).
async function migrarLlaveEscuela() {
  if (await existe('restriccion', 'beneficiarios', 'fk_beneficiarios_escuela')) return;
  await pool.query("UPDATE beneficiarios SET escuela_cct = NULL WHERE TRIM(escuela_cct) = ''");
  const [[{ huerfanos }]] = await pool.query(
    `SELECT COUNT(*) AS huerfanos FROM beneficiarios b
      WHERE b.escuela_cct IS NOT NULL AND NOT EXISTS (SELECT 1 FROM escuelas e WHERE e.cct = b.escuela_cct)`
  );
  if (huerfanos) {
    console.warn(
      `[dif] ${huerfanos} beneficiario(s) tienen un escuela_cct que no está en el catálogo: no se creó ` +
        'fk_beneficiarios_escuela. Corrija esos CCT (o cargue el catálogo) y reinicie la API.'
    );
    return;
  }
  await pool.query(
    `ALTER TABLE beneficiarios ADD CONSTRAINT fk_beneficiarios_escuela FOREIGN KEY (escuela_cct)
       REFERENCES escuelas(cct) ON UPDATE CASCADE ON DELETE RESTRICT`
  );
  console.log('[dif] Llave foránea fk_beneficiarios_escuela agregada (ON UPDATE CASCADE, ON DELETE RESTRICT)');
}

// Inmutabilidad de la bitácora: dos triggers que rechazan UPDATE y DELETE sobre
// `auditoria`. El usuario de la app (dif_app) no tiene el privilegio TRIGGER (ni
// DROP), así que los crea un administrador con root una sola vez:
//   npm run db:auditoria   (raíz del repo; ejecuta backend/src/db/auditoriaInmutable.sql)
// Sin los triggers la bitácora funciona, pero se avisa en cada arranque.
// Estado de registro del beneficiario (services/estadoRegistro.js), idempotente: en
// bases anteriores agrega la columna, su CHECK y su índice. Siempre recalcula todos
// los estados al arrancar, porque dependen del ciclo escolar vigente.
async function migrarEstadoRegistro() {
  await asegurarColumna('beneficiarios', 'estado_registro', "VARCHAR(25) NOT NULL DEFAULT 'preregistro' AFTER activo");
  if (!(await existe('restriccion', 'beneficiarios', 'chk_beneficiarios_estado'))) {
    await pool.query(`ALTER TABLE beneficiarios ADD CONSTRAINT chk_beneficiarios_estado CHECK (estado_registro IN (${SQL_ESTADOS}))`);
  }
  if (!(await existe('indice', 'beneficiarios', 'idx_beneficiarios_estado'))) {
    await pool.query('ALTER TABLE beneficiarios ADD INDEX idx_beneficiarios_estado (estado_registro)');
  }
  const cambiados = await recalcularEstados(pool);
  if (cambiados) console.log(`[dif] Estados de registro recalculados: ${cambiados}`);
  vigilarCicloEscolar(pool);
}

// dif_app no tiene el privilegio TRIGGER, así que information_schema.TRIGGERS le
// sale vacío aunque los triggers existan. Si no los ve, los prueba: intenta un
// UPDATE y un DELETE sobre la primera fila dentro de una transacción que siempre
// se revierte; un trigger presente los rechaza con SQLSTATE 45000.
async function triggerResponde(sql) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(sql);
    return false;
  } catch (err) {
    if (err.sqlState === '45000') return true;
    throw err;
  } finally {
    await conn.rollback();
    conn.release();
  }
}

async function revisarAuditoriaInmutable() {
  const pruebas = {
    trg_auditoria_sin_update: 'UPDATE auditoria SET ip = ip ORDER BY id LIMIT 1',
    trg_auditoria_sin_delete: 'DELETE FROM auditoria ORDER BY id LIMIT 1',
  };
  const [[{ eventos }]] = await pool.query('SELECT COUNT(*) AS eventos FROM auditoria');
  const faltan = [];
  for (const [trigger, sql] of Object.entries(pruebas)) {
    if (await existe('trigger', 'auditoria', trigger)) continue;
    // Bitácora vacía: no hay fila con qué probar; se confirma con el primer evento.
    if (!eventos) return;
    if (!(await triggerResponde(sql))) faltan.push(trigger);
  }
  if (faltan.length) {
    console.warn(
      `[dif] La bitácora de auditoría aún no es inmutable (faltan ${faltan.join(', ')}). ` +
        'Ejecute una vez, desde la raíz del repo: npm run db:auditoria'
    );
  }
}

// Factor de costo de bcrypt para contraseñas nuevas. Los hashes ya guardados con
// otro costo siguen verificándose: bcrypt guarda el costo dentro del propio hash.
export const BCRYPT_COSTO = 12;

async function seedAdmin() {
  const [rows] = await pool.query('SELECT COUNT(*) AS n FROM usuarios');
  if (rows[0].n > 0) return;

  const email = process.env.ADMIN_EMAIL || ADMIN_DEMO.email;
  const password = process.env.ADMIN_PASSWORD || ADMIN_DEMO.password;
  // En producción no se acepta la contraseña de ejemplo para la primera cuenta.
  if (ES_PRODUCCION && (password === ADMIN_DEMO.password || password.length < 12)) {
    throw new Error('En producción defina ADMIN_PASSWORD (12+ caracteres, distinta de la de ejemplo) para crear el administrador');
  }
  const hash = await bcrypt.hash(password, BCRYPT_COSTO);

  await pool.query('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)', [
    'Administrador',
    email,
    hash,
    'admin',
  ]);

  console.log(`[dif] Usuario administrador creado -> ${email}${ES_PRODUCCION ? '' : ` / ${password}`}`);
}

// Cuentas de demostración para probar las vistas de Operador y Consultor
// (ver frontend/src/utils/roles.js). Se insertan solo si el correo todavía
// no existe, así que correr esto en una base ya sembrada es seguro.
async function seedDemoRole(email, password, nombre, rol) {
  const [rows] = await pool.query('SELECT id FROM usuarios WHERE email = ?', [email]);
  if (rows.length > 0) return;

  const hash = await bcrypt.hash(password, BCRYPT_COSTO);
  await pool.query('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES (?, ?, ?, ?)', [
    nombre,
    email,
    hash,
    rol,
  ]);
  console.log(`[dif] Usuario de demostración creado -> ${email} / ${password} (rol: ${rol})`);
}

// Solo fuera de producción: sus contraseñas son públicas (db/cuentasDemo.js).
async function seedDemoRoles() {
  if (ES_PRODUCCION) return;
  for (const { email, password, nombre, rol } of ROLES_DEMO) await seedDemoRole(email, password, nombre, rol);
}

// Correspondencia con el Diccionario de Datos (Capítulo III). El diccionario
// usa la convención lógica `tbl_<entidad>`; físicamente las tablas se crean
// en plural y sin prefijo, que es el nombre que usan todas las consultas SQL
// de los controladores:
//
//   Diccionario (lógico)   Tabla física en MySQL    Estado
//   ---------------------  -----------------------  ---------------------------
//   tbl_usuarios           usuarios                 implementada
//   tbl_beneficiarios      beneficiarios            implementada
//   tbl_expedientes        casos + notas_caso       implementada (el expediente
//                                                   es beneficiario + sus casos)
//   tbl_roles              usuarios.rol (VARCHAR)   sin tabla propia; valores
//                                                   'admin' | 'operador' | 'consultor'
//   tbl_escuelas           escuelas                 implementada; se llena con la
//                                                   carga del padrón (routes/importPadron.js)
//   tbl_expedientes        documentos               implementada: archivos PDF/JPG/PNG por
//                                                   beneficiario (FK) y escuela (FK cct), con
//                                                   ciclo_escolar obligatorio (AAAA-AAAA)
//   tbl_reportes           reportes_emitidos        implementada: bitácora de reportes oficiales
//                                                   (folio, formato, SHA-256 real, autor)
//   tbl_auditoria          auditoria                implementada: bitácora inmutable con cadena
//                                                   SHA-256 (services/auditoria.js)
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
  // Gestión de cuentas (Usuarios y Roles). Las cuentas no se borran: se desactivan
  // (activo = 0), porque la auditoría las referencia con ON DELETE RESTRICT.
  // sesion_version va dentro del JWT: subirla (desactivar, cambiar rol o contraseña)
  // cierra al instante las sesiones abiertas de esa cuenta. debe_cambiar_password
  // obliga a reemplazar la contraseña temporal que generó el Administrador.
  await asegurarColumna('usuarios', 'cargo', 'VARCHAR(150) NULL AFTER nombre');
  await asegurarColumna('usuarios', 'activo', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER rol');
  await asegurarColumna('usuarios', 'debe_cambiar_password', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER activo');
  await asegurarColumna('usuarios', 'sesion_version', 'INT NOT NULL DEFAULT 0 AFTER debe_cambiar_password');
  await asegurarColumna('usuarios', 'ultimo_acceso', 'DATETIME NULL AFTER sesion_version');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS beneficiarios (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nombre VARCHAR(255) NOT NULL,
      apellido_paterno VARCHAR(255) NOT NULL,
      apellido_materno VARCHAR(255),
      curp VARCHAR(80),
      curp_hash CHAR(64),
      curp_base_hash CHAR(64),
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
      tutor_nombre VARCHAR(1400),
      tutor_curp VARCHAR(80),
      tutor_telefono VARCHAR(80),
      activo TINYINT(1) NOT NULL DEFAULT 1,
      estado_registro VARCHAR(25) NOT NULL DEFAULT 'preregistro',
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT chk_beneficiarios_estado CHECK (estado_registro IN (${SQL_ESTADOS})),
      INDEX idx_beneficiarios_estado (estado_registro),
      UNIQUE KEY uq_beneficiarios_curp_hash (curp_hash),
      INDEX idx_beneficiarios_curp_base (curp_base_hash),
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

  // Catálogo de planteles. Por ahora solo lo alimenta la carga del padrón
  // (hoja "Escuelas" del libro de Formatos de Entrega); beneficiarios.escuela_cct
  // guarda la misma clave, sin llave foránea para no alterar la tabla existente.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS escuelas (
      cct VARCHAR(20) PRIMARY KEY,
      nombre VARCHAR(255) NOT NULL,
      localidad VARCHAR(255),
      ruta VARCHAR(50),
      nivel VARCHAR(50),
      turno VARCHAR(50),
      sostenimiento VARCHAR(50),
      marginacion VARCHAR(50),
      num_beneficiarios INT,
      folio INT,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_escuelas_ruta (ruta)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await migrarRutaEscuelas();

  // Documentos anexos al expediente (actas, CURP, comprobantes…). Aquí solo se
  // guardan los metadatos; el archivo vive en DOCUMENTOS_DIR con un nombre UUID
  // (ver utils/almacenDocumentos.js) y solo se entrega por la API con JWT.
  // Una fila por versión: al reemplazar un documento, la anterior queda con
  // activo = 0 como historial. Cada documento pertenece a un ciclo escolar
  // (ciclo_escolar, "AAAA-AAAA") y conserva el CCT del alumno en ese momento, de
  // modo que el historial por periodo lectivo no cambia aunque el padrón del
  // DIFEM se actualice, o el alumno cambie de grado o de escuela.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS documentos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      beneficiario_id INT NULL,
      escuela_cct VARCHAR(20) NULL,
      categoria VARCHAR(40) NOT NULL,
      ciclo_escolar VARCHAR(9) NOT NULL,
      nombre_original VARCHAR(255) NOT NULL,
      descripcion VARCHAR(255) NULL,
      archivo VARCHAR(80) NOT NULL UNIQUE,
      mime VARCHAR(50) NOT NULL,
      tamano_bytes INT NOT NULL,
      sha256 CHAR(64) NOT NULL,
      subido_por INT NULL,
      activo TINYINT(1) NOT NULL DEFAULT 1,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_documentos_beneficiario FOREIGN KEY (beneficiario_id)
        REFERENCES beneficiarios(id) ON DELETE CASCADE,
      CONSTRAINT fk_documentos_escuela FOREIGN KEY (escuela_cct)
        REFERENCES escuelas(cct) ON DELETE CASCADE,
      CONSTRAINT fk_documentos_usuario FOREIGN KEY (subido_por)
        REFERENCES usuarios(id) ON DELETE SET NULL,
      CONSTRAINT chk_documentos_ciclo CHECK (ciclo_escolar REGEXP '^[0-9]{4}-[0-9]{4}$'),
      INDEX idx_documentos_beneficiario (beneficiario_id, activo),
      INDEX idx_documentos_escuela (escuela_cct, activo),
      INDEX idx_documentos_ciclo (beneficiario_id, ciclo_escolar, categoria, activo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  // Bases creadas antes de que existieran estas columnas (CREATE TABLE IF NOT EXISTS no las agrega).
  await asegurarColumna('documentos', 'descripcion', 'VARCHAR(255) NULL AFTER nombre_original');
  await migrarCicloEscolar();

  // Reportes oficiales emitidos (Generación de Reportes Oficiales). Cada fila es un
  // archivo PDF o XLSX ya generado: vive en REPORTES_DIR con nombre UUID y se
  // entrega por la API con JWT. `sha256` es el hash real del archivo, calculado al
  // emitirlo y comprobado de nuevo en cada descarga. `folio` se asigna tras el
  // INSERT (usa el id), por eso admite NULL mientras dura la transacción.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reportes_emitidos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      folio VARCHAR(30) NULL UNIQUE,
      tipo VARCHAR(30) NOT NULL,
      formato VARCHAR(4) NOT NULL,
      ciclo_escolar VARCHAR(9) NOT NULL,
      archivo VARCHAR(80) NOT NULL UNIQUE,
      tamano_bytes INT NOT NULL DEFAULT 0,
      sha256 CHAR(64) NULL,
      filas INT NOT NULL DEFAULT 0,
      generado_por INT NULL,
      fecha_inicio DATE NULL,
      fecha_fin DATE NULL,
      creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_reportes_usuario FOREIGN KEY (generado_por)
        REFERENCES usuarios(id) ON DELETE SET NULL,
      CONSTRAINT chk_reportes_formato CHECK (formato IN ('pdf', 'xlsx')),
      CONSTRAINT chk_reportes_ciclo CHECK (ciclo_escolar REGEXP '^[0-9]{4}-[0-9]{4}$'),
      INDEX idx_reportes_creado (creado_en),
      INDEX idx_reportes_tipo (tipo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  // Periodo opcional (rango de fechas) con el que se emitió el reporte; NULL = todo el ciclo.
  await asegurarColumna('reportes_emitidos', 'fecha_inicio', 'DATE NULL AFTER generado_por');
  await asegurarColumna('reportes_emitidos', 'fecha_fin', 'DATE NULL AFTER fecha_inicio');

  // Bitácora de auditoría (Auditoría Forense). Una fila por alta, edición, baja o
  // carga; nunca se modifica ni se borra (triggers de revisarAuditoriaInmutable).
  // Cada fila encadena el SHA-256 de la anterior (hash_anterior → hash): borrar,
  // insertar o alterar una fila por fuera de la API rompe la cadena y se detecta con
  // GET /api/auditoria/verificar. `detalles` es JSON en texto (LONGTEXT + JSON_VALID)
  // para conservar exactamente los bytes con los que se calculó el hash.
  // usuario_id con ON DELETE RESTRICT: una cuenta con historial no se puede borrar.
  // `auditoria_cadena` guarda el último hash; bloquearlo (FOR UPDATE) serializa las
  // inserciones para que dos transacciones simultáneas no partan la cadena.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auditoria (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      usuario_id INT NULL,
      accion VARCHAR(20) NOT NULL,
      tabla_afectada VARCHAR(40) NOT NULL,
      registro_id VARCHAR(40) NULL,
      ip VARCHAR(45) NULL,
      detalles LONGTEXT NULL,
      fecha DATETIME(3) NOT NULL,
      hash_anterior CHAR(64) NOT NULL,
      hash CHAR(64) NOT NULL,
      CONSTRAINT fk_auditoria_usuario FOREIGN KEY (usuario_id)
        REFERENCES usuarios(id) ON DELETE RESTRICT,
      CONSTRAINT chk_auditoria_accion CHECK (accion IN ('ALTA', 'EDICION', 'BAJA', 'REACTIVACION', 'ELIMINACION', 'CARGA')),
      CONSTRAINT chk_auditoria_detalles CHECK (detalles IS NULL OR JSON_VALID(detalles)),
      UNIQUE KEY uq_auditoria_hash (hash),
      INDEX idx_auditoria_fecha (fecha),
      INDEX idx_auditoria_registro (tabla_afectada, registro_id),
      INDEX idx_auditoria_usuario (usuario_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auditoria_cadena (
      id TINYINT PRIMARY KEY,
      ultimo_hash CHAR(64) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await pool.query("INSERT IGNORE INTO auditoria_cadena (id, ultimo_hash) VALUES (1, REPEAT('0', 64))");

  await migrarCifradoBeneficiarios();
  await migrarLlaveEscuela();
  await migrarEstadoRegistro();
  await revisarAuditoriaInmutable();

  await seedAdmin();
  await seedDemoRoles();
} catch (err) {
  console.error(
    `[dif] Conectó a MySQL pero no se pudo preparar el esquema en "${MYSQL_DATABASE}".\n` +
      `[dif] Verifique que el usuario "${MYSQL_USER}" tenga permisos CREATE/ALTER sobre esa base de datos.\n` +
      `[dif] Detalle: ${errorDetail(err)}`
  );
  process.exit(1);
}

export default pool;
