import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { cicloEscolarDe } from '../utils/cicloEscolar.js';

// Estado de registro del beneficiario (columna beneficiarios.estado_registro).
// No se captura a mano: se DERIVA de los datos y del expediente, y se recalcula en
// la misma transacción de cada cambio (alta, edición, baja, carga de documentos,
// carga del padrón), al arrancar la API y al cambiar el ciclo escolar.
//
//   preregistro              alumno en el padrón (la carga del DIFEM trae identidad y
//                            plantel) al que le falta algún dato del Formato de
//                            Pre-registro y Registro: tutor, somatometría o domicilio
//   registro_completo        ya tiene todos los datos del formato (CAMPOS_REGISTRO)
//   documentacion_entregada  además tiene su Expediente Integral del ciclo vigente
//   baja                     baja lógica (activo = 0); al reactivarse vuelve a calcularse
export const ESTADOS = ['preregistro', 'registro_completo', 'documentacion_entregada', 'baja'];
export const ETIQUETAS_ESTADO = {
  preregistro: 'Preregistro',
  registro_completo: 'Registro completo',
  documentacion_entregada: 'Documentación entregada',
  baja: 'Baja',
};

/**
 * Estados que abarca el filtro ?registro= del listado de Beneficiarios. Las etapas son
 * acumuladas: quien entregó documentación también tiene su registro completo.
 */
export const estadosDelFiltro = (registro) =>
  registro === 'registro_completo' ? ['registro_completo', 'documentacion_entregada'] : [registro];

// Datos del registro: los mismos criterios del checklist oficial del Expediente
// Integral (DOCUMENTOS_PADRON[0].criterios: CURP y nombre del alumno, CURP y nombre
// del tutor, CCT, peso, talla y domicilio). `sql` es la condición de "tiene el dato";
// las columnas cifradas se comprueban sin descifrar (vacío = NULL).
export const CAMPOS_REGISTRO = [
  { campo: 'curp', etiqueta: 'CURP del alumno', sql: 'b.curp_hash IS NOT NULL' },
  { campo: 'nombre', etiqueta: 'Nombre del alumno', sql: "TRIM(b.nombre) <> '' AND TRIM(b.apellido_paterno) <> ''" },
  { campo: 'escuela_cct', etiqueta: 'Plantel (CCT)', sql: "b.escuela_cct IS NOT NULL AND b.escuela_cct <> ''" },
  { campo: 'tutor_nombre', etiqueta: 'Nombre del tutor', sql: "b.tutor_nombre IS NOT NULL AND b.tutor_nombre <> ''" },
  { campo: 'tutor_curp', etiqueta: 'CURP del tutor', sql: "b.tutor_curp IS NOT NULL AND b.tutor_curp <> ''" },
  { campo: 'peso', etiqueta: 'Peso', sql: 'b.peso IS NOT NULL' },
  { campo: 'talla', etiqueta: 'Talla', sql: 'b.talla IS NOT NULL' },
  { campo: 'direccion', etiqueta: 'Domicilio', sql: "b.direccion IS NOT NULL AND TRIM(b.direccion) <> ''" },
];

const EXPEDIENTE = DOCUMENTOS_PADRON[0].clave;

// Expresión SQL del estado para la fila `b` de beneficiarios; un solo parámetro: el ciclo.
export const SQL_ESTADO = `CASE
    WHEN b.activo = 0 THEN 'baja'
    WHEN NOT (${CAMPOS_REGISTRO.map((c) => `(${c.sql})`).join(' AND ')}) THEN 'preregistro'
    WHEN EXISTS (SELECT 1 FROM documentos d
                  WHERE d.beneficiario_id = b.id AND d.categoria = '${EXPEDIENTE}'
                    AND d.ciclo_escolar = ? AND d.activo = 1) THEN 'documentacion_entregada'
    ELSE 'registro_completo'
  END`;

/**
 * Recalcula el estado de los beneficiarios indicados (o de todos). `conn` puede ser
 * una conexión con transacción abierta o el pool. Devuelve cuántas filas cambiaron.
 */
export async function recalcularEstados(conn, { ids = null, ciclo = cicloEscolarDe() } = {}) {
  const lista = ids === null ? null : [...new Set([].concat(ids).filter((id) => id !== null && id !== undefined))];
  if (lista && !lista.length) return 0;
  // actualizado_en se asigna a sí misma para que su ON UPDATE CURRENT_TIMESTAMP no la
  // mueva: recalcular el estado no es una edición del registro.
  const [r] = await conn.query(
    `UPDATE beneficiarios b SET b.estado_registro = ${SQL_ESTADO}, b.actualizado_en = b.actualizado_en${lista ? ' WHERE b.id IN (?)' : ''}`,
    lista ? [ciclo, lista] : [ciclo]
  );
  return r.changedRows;
}

/**
 * Recalcula el estado de un beneficiario dentro de la transacción de su cambio y
 * devuelve la transición { antes, despues } para la auditoría, o null si no cambió.
 * `antes` es el estado_registro leído antes del cambio (undefined en un alta).
 */
export async function actualizarEstado(conn, id, antes) {
  await recalcularEstados(conn, { ids: [id] });
  const [[fila]] = await conn.query('SELECT estado_registro FROM beneficiarios WHERE id = ?', [id]);
  const despues = fila?.estado_registro ?? null;
  return (antes ?? null) === despues ? null : { antes: antes ?? null, despues };
}

/** Agrega la transición de estado a los cambios de un evento de auditoría. */
export const conEstado = (cambios, transicion) => (transicion ? { ...cambios, estado_registro: transicion } : cambios);

/** Datos del registro que le faltan a un beneficiario (fila ya descifrada o con curp_hash). */
export function faltantesRegistro(b) {
  const vacio = (v) => v === null || v === undefined || String(v).trim() === '';
  return CAMPOS_REGISTRO.filter(({ campo }) => {
    if (campo === 'curp') return vacio(b.curp) && vacio(b.curp_hash);
    if (campo === 'nombre') return vacio(b.nombre) || vacio(b.apellido_paterno);
    return vacio(b[campo]);
  }).map((c) => c.etiqueta);
}

/**
 * El estado depende del ciclo escolar vigente (el expediente es por ciclo): al
 * cambiar de ciclo con la API encendida, todos se recalculan. Se revisa cada hora.
 */
export function vigilarCicloEscolar(pool) {
  let ciclo = cicloEscolarDe();
  const timer = setInterval(async () => {
    const actual = cicloEscolarDe();
    if (actual === ciclo) return;
    try {
      const n = await recalcularEstados(pool, { ciclo: actual });
      console.log(`[dif] Ciclo escolar ${actual}: ${n} estados de registro recalculados`);
      ciclo = actual;
    } catch (err) {
      console.error('[dif] No se pudieron recalcular los estados de registro:', err.message);
    }
  }, 60 * 60 * 1000);
  timer.unref();
}
