import pool from '../db/database.js';
import { SIN_FILTRO, condicion } from './alcanceReporte.js';

// Padrón al corte: la base única de todos los reportes de una emisión. Cuenta a los
// alumnos activos y separa a los que tienen un CCT que no está en el catálogo de escuelas
// ("Sin plantel en catálogo"): los reportes que agrupan por plantel, localidad, turno o
// ruta los muestran en un renglón propio, así todos suman el mismo total de alumnos y
// el "% del padrón" usa siempre el mismo denominador.
//
// `exp` (opcional) = { sql, params } de la condición "con expediente" del reporte.
// `filtro` (opcional): cuenta solo a los alumnos de los planteles filtrados (reporte parcial);
// quien no tiene plantel en el catálogo queda fuera.
export async function padronAlCorte(exp = null, db = pool, filtro = SIN_FILTRO) {
  const [[r]] = await db.query(
    `SELECT COUNT(*) AS activos,
            COALESCE(SUM(e.cct IS NULL), 0) AS sin_plantel,
            COALESCE(SUM(e.cct IS NULL AND b.genero = 'Femenino'), 0) AS sp_mujeres,
            COALESCE(SUM(e.cct IS NULL AND b.genero = 'Masculino'), 0) AS sp_hombres,
            COALESCE(SUM(e.cct IS NULL AND b.curp_hash IS NOT NULL), 0) AS sp_curp,
            ${exp ? `COALESCE(SUM(e.cct IS NULL AND ${exp.sql}), 0)` : '0'} AS sp_expediente
       FROM beneficiarios b
       LEFT JOIN escuelas e ON e.cct = b.escuela_cct
      WHERE b.activo = 1${condicion(filtro, 'AND')}`,
    [...(exp ? exp.params : []), ...filtro.params]
  );
  const n = (v) => Number(v) || 0;
  return {
    activos: n(r.activos),
    sinPlantel: {
      alumnos: n(r.sin_plantel),
      mujeres: n(r.sp_mujeres),
      hombres: n(r.sp_hombres),
      curp: n(r.sp_curp),
      conExpediente: n(r.sp_expediente),
    },
  };
}

export const SIN_PLANTEL = 'Sin plantel en catálogo';
