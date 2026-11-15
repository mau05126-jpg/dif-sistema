import 'dotenv/config';
import pool from '../db/database.js';
import { descifrar } from '../utils/cifrado.js';

// Migración de datos (una sola vez, idempotente): completa `fecha_nacimiento`
// de los alumnos cargados desde el padrón de Excel que la traen vacía,
// tomándola de la propia CURP.
//
//   npm run db:fechas-curp              aplica los cambios
//   npm run db:fechas-curp -- --simular  solo informa qué cambiaría
//
// Alcance: la tabla `beneficiarios` no guarda el origen del registro, así que
// "viene del padrón" se identifica como lo deja la carga del Excel
// (controllers/importPadronController.js): CURP y escuela_cct capturadas. Un
// registro con fecha ya capturada nunca se toca, y correr el script otra vez
// no cambia nada. Los demás datos faltantes (tutor, peso, talla, domicilio…)
// se integran después con el Registro por PDF.
//
// CURP, posiciones 5–10: AAMMDD. El siglo lo da la posición 17 (homoclave):
// dígito = nacido antes de 2000, letra = 2000 en adelante (misma regla que
// datosDeCurp() en services/extraccionRegistro.js).

const SIMULAR = process.argv.includes('--simular');

const CURP_FECHA_RE = /^[A-Z][AEIOUX][A-Z]{2}(\d{2})(\d{2})(\d{2})[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}([A-Z\d])\d$/;

// Devuelve "AAAA-MM-DD" o null si la CURP no tiene formato válido o la fecha
// no existe en el calendario (p. ej. 30 de febrero), para no guardar basura.
export function fechaNacimientoDeCurp(curp) {
  const m = CURP_FECHA_RE.exec(String(curp || '').trim().toUpperCase());
  if (!m) return null;
  const [, aa, mm, dd, diferenciador] = m;
  const anio = Number((/\d/.test(diferenciador) ? '19' : '20') + aa);
  const fecha = new Date(Date.UTC(anio, Number(mm) - 1, Number(dd)));
  if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== Number(mm) - 1 || fecha.getUTCDate() !== Number(dd)) {
    return null;
  }
  return fecha.toISOString().slice(0, 10);
}

async function main() {
  const [pendientes] = await pool.query(
    `SELECT id, curp FROM beneficiarios
      WHERE fecha_nacimiento IS NULL
        AND curp IS NOT NULL AND curp <> ''
        AND escuela_cct IS NOT NULL AND escuela_cct <> ''`
  );

  const actualizables = [];
  const invalidas = [];
  for (const { id, curp } of pendientes) {
    const fecha = fechaNacimientoDeCurp(descifrar(curp)); // la CURP se guarda cifrada
    if (fecha) actualizables.push([fecha, id]);
    else invalidas.push(id);
  }

  console.log(`[dif] Alumnos del padrón sin fecha de nacimiento: ${pendientes.length}`);
  console.log(`[dif]   con fecha obtenible de la CURP: ${actualizables.length}`);
  if (invalidas.length) {
    // Solo ids (nunca CURP ni nombres) para revisarlos a mano.
    console.log(`[dif]   CURP con formato o fecha inválida (se omiten): ${invalidas.length}`);
    console.log(`[dif]   ids: ${invalidas.slice(0, 50).join(', ')}${invalidas.length > 50 ? ', …' : ''}`);
  }

  if (SIMULAR) {
    console.log('[dif] Modo --simular: no se modificó la base de datos.');
    return;
  }
  if (!actualizables.length) {
    console.log('[dif] Nada que actualizar.');
    return;
  }

  const conn = await pool.getConnection();
  try {
    // Todo o nada. La condición `fecha_nacimiento IS NULL` se repite en el
    // UPDATE por si alguien capturó la fecha mientras corría el script.
    await conn.beginTransaction();
    let actualizados = 0;
    for (const [fecha, id] of actualizables) {
      const [r] = await conn.query(
        'UPDATE beneficiarios SET fecha_nacimiento = ? WHERE id = ? AND fecha_nacimiento IS NULL',
        [fecha, id]
      );
      actualizados += r.affectedRows;
    }
    await conn.commit();
    console.log(`[dif] fecha_nacimiento completada en ${actualizados} beneficiario(s).`);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

try {
  await main();
} catch (err) {
  console.error(`[dif] Error al completar fechas de nacimiento: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
