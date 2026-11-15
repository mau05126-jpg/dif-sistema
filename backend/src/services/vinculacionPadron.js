// Cruce entre el Registro por PDF y el padrón cargado por Excel (tabla
// `beneficiarios`, misma tabla para ambos orígenes).
//
// El alumno se busca en este orden; las filas se bloquean (FOR UPDATE) dentro de la
// transacción del registro para que dos registros simultáneos no dupliquen al alumno:
//   1. CURP exacta ............................ la llave natural (UNIQUE) del padrón.
//   2. Misma CURP salvo homoclave/dígito ...... mismos 16 primeros caracteres: es la
//      misma persona con la CURP capturada mal en el Excel (o leída mal antes).
//   3. Mismo nombre completo y fecha de nacimiento (la del PDF sale de su CURP):
//      un alumno del Excel sin CURP o con una CURP con otro error de captura.
//   4. Sin coincidencia ......................... alumno de nuevo ingreso.
// En 2 y 3 solo se vincula si hay UN candidato (si hay varios, en el plantel del
// documento); con varios no se adivina: se registra como nuevo y se avisa con los ids
// para que el operador los revise. Las comparaciones de texto usan el cotejamiento de
// la tabla (utf8mb4_0900_ai_ci): sin distinguir mayúsculas ni acentos.
//
// La CURP está cifrada en reposo (utils/cifrado.js): 1 y 2 se resuelven con sus
// índices HMAC (curp_hash = CURP completa, curp_base_hash = sus 16 primeros
// caracteres) y las filas se devuelven ya descifradas.
import { descifrarBeneficiario, hashCurp, hashCurpBase } from '../utils/cifrado.js';

const COLUMNAS = 'id, curp, nombre, apellido_paterno, apellido_materno, fecha_nacimiento, escuela_cct, activo';

async function buscar(conn, condicion, params) {
  const [filas] = await conn.query(`SELECT ${COLUMNAS} FROM beneficiarios WHERE ${condicion} FOR UPDATE`, params);
  return filas.map(descifrarBeneficiario);
}

function unico(filas, cct) {
  if (filas.length === 1) return filas[0];
  const delPlantel = cct ? filas.filter((f) => f.escuela_cct === cct) : [];
  return delPlantel.length === 1 ? delPlantel[0] : null;
}

/**
 * @param conn   conexión con una transacción abierta
 * @param ficha  ficha ya validada (curp, nombre, apellidos, fecha_nacimiento, escuela_cct)
 * @returns {{ existente, metodo, curpAnterior, ambiguos }}
 */
export async function vincularConPadron(conn, ficha) {
  const { curp, nombre, apellido_paterno: paterno, apellido_materno: materno, fecha_nacimiento: nacimiento, escuela_cct: cct } = ficha;

  const [exacto] = curp ? await buscar(conn, 'curp_hash = ?', [hashCurp(curp)]) : [];
  if (exacto) return { existente: exacto, metodo: 'curp', curpAnterior: null, ambiguos: [] };

  const ambiguos = [];
  if (curp?.length === 18) {
    const similares = await buscar(conn, 'curp_base_hash = ? AND curp_hash <> ?', [hashCurpBase(curp), hashCurp(curp)]);
    const candidato = unico(similares, cct);
    if (candidato) return { existente: candidato, metodo: 'curp_homoclave', curpAnterior: candidato.curp, ambiguos: [] };
    ambiguos.push(...similares);
  }

  if (nombre && paterno && nacimiento) {
    const homonimos = await buscar(
      conn,
      `TRIM(nombre) = ? AND TRIM(apellido_paterno) = ? AND COALESCE(TRIM(apellido_materno), '') = ?
          AND fecha_nacimiento = ?`,
      [nombre.trim(), paterno.trim(), (materno || '').trim(), nacimiento]
    );
    const candidato = unico(homonimos, cct);
    if (candidato) return { existente: candidato, metodo: 'nombre_y_fecha', curpAnterior: candidato.curp || null, ambiguos: [] };
    ambiguos.push(...homonimos.filter((h) => !ambiguos.some((a) => a.id === h.id)));
  }

  return { existente: null, metodo: 'nuevo_ingreso', curpAnterior: null, ambiguos };
}

export const DESCRIPCION_METODO = {
  curp: 'Vinculado al padrón por su CURP.',
  curp_homoclave: 'Vinculado al padrón por su CURP (coincide salvo homoclave/dígito verificador).',
  nombre_y_fecha: 'Vinculado al padrón por nombre completo y fecha de nacimiento.',
  nuevo_ingreso: 'Alumno de nuevo ingreso: no estaba en el padrón cargado.',
};
