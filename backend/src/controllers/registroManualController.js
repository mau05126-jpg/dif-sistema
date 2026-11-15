import pool from '../db/database.js';
import { COLUMNAS_FICHA, validarFicha } from '../services/extraccionRegistro.js';
import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { DESCRIPCION_METODO, vincularConPadron } from '../services/vinculacionPadron.js';
import { cifrarBeneficiario, descifrarBeneficiario } from '../utils/cifrado.js';
import { actorDe, diferencias, referenciaBeneficiario, registrarAuditoria } from '../services/auditoria.js';
import { actualizarEstado, conEstado } from '../services/estadoRegistro.js';

// La ficha llega en claro y se guarda con la CURP y los datos del tutor cifrados.
async function filaCompleta(conn, id) {
  const [[fila]] = await conn.query('SELECT * FROM beneficiarios WHERE id = ? FOR UPDATE', [id]);
  return descifrarBeneficiario(fila);
}

async function leerBeneficiario(id) {
  const [[fila]] = await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [id]);
  return descifrarBeneficiario(fila);
}

// Registro manual desde el modal "Registrar Nuevo Beneficiario" (Beneficiarios.jsx).
// Usa la MISMA ficha, validación y cruce con el padrón que el Registro por PDF
// (registroPdfController.js); la única diferencia es que no hay archivo que archivar.
//   POST /api/beneficiarios/registro-manual  → alta (o actualización si ya está en el padrón)
//   PUT  /api/beneficiarios/:id/ficha        → edición de un beneficiario existente
const REQUERIDOS = DOCUMENTOS_PADRON[0].requeridos;

const escuelaPorCct = async (cct) => {
  const [[e]] = await pool.query('SELECT cct, nombre FROM escuelas WHERE cct = ?', [cct]);
  return e || null;
};

// Valida la ficha y resuelve el nombre oficial del plantel. Devuelve { ficha, errores }.
async function prepararFicha(body) {
  const { ficha, errores } = validarFicha(body || {}, { requeridos: REQUERIDOS });
  delete ficha.escuela_nombre; // siempre sale del catálogo, nunca del cliente
  if (ficha.escuela_cct) {
    const escuela = await escuelaPorCct(ficha.escuela_cct);
    if (!escuela) errores.push(`escuela_cct: ${ficha.escuela_cct} no existe en el catálogo de escuelas`);
    else ficha.escuela_nombre = escuela.nombre;
  }
  return { ficha, errores };
}

export async function registrarManual(req, res) {
  const { ficha, errores } = await prepararFicha(req.body);
  if (errores.length) {
    return res.status(422).json({ error: 'La ficha no pasó la validación; corrija los campos y vuelva a enviar', errores });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Cruce con el padrón: CURP exacta, CURP salvo homoclave, o nombre y fecha de
    // nacimiento; si no, nuevo ingreso (mismo criterio que el Registro por PDF).
    const vinculo = await vincularConPadron(conn, ficha);
    const { existente } = vinculo;
    const fila = cifrarBeneficiario(ficha);
    const columnas = Object.keys(fila);
    // Un alumno dado de baja que se vuelve a registrar queda inscrito de nuevo.
    const reactivar = existente?.activo === 0;
    let beneficiarioId;
    let accion;
    if (existente) {
      const anterior = await filaCompleta(conn, existente.id);
      await conn.query(
        `UPDATE beneficiarios SET ${columnas.map((c) => `${c} = ?`).join(', ')}, ${reactivar ? 'activo = 1, ' : ''}actualizado_en = NOW() WHERE id = ?`,
        [...columnas.map((c) => fila[c]), existente.id]
      );
      beneficiarioId = existente.id;
      accion = 'actualizado';
      const estado = await actualizarEstado(conn, beneficiarioId, anterior.estado_registro);
      const cambios = conEstado(diferencias(anterior, ficha, COLUMNAS_FICHA), estado);
      if (reactivar) cambios.activo = { antes: '0', despues: '1' };
      if (Object.keys(cambios).length) {
        await registrarAuditoria(conn, actorDe(req), {
          accion: reactivar ? 'REACTIVACION' : 'EDICION',
          tabla: 'beneficiarios',
          registroId: beneficiarioId,
          detalles: { referencia: referenciaBeneficiario({ ...anterior, ...ficha }), origen: 'registro_manual', vinculacion: vinculo.metodo, cambios },
        });
      }
    } else {
      const [r] = await conn.query(
        `INSERT INTO beneficiarios (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`,
        columnas.map((c) => fila[c])
      );
      beneficiarioId = r.insertId;
      accion = 'creado';
      const estado = await actualizarEstado(conn, beneficiarioId);
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'ALTA',
        tabla: 'beneficiarios',
        registroId: beneficiarioId,
        detalles: { referencia: referenciaBeneficiario(ficha), origen: 'registro_manual', cambios: conEstado(diferencias({}, ficha, COLUMNAS_FICHA), estado) },
      });
    }
    await conn.commit();

    const beneficiario = await leerBeneficiario(beneficiarioId);
    const advertencias = [];
    if (vinculo.curpAnterior && vinculo.curpAnterior !== beneficiario.curp) {
      advertencias.push(`En el padrón el alumno tenía la CURP ${vinculo.curpAnterior}; se corrigió con la capturada (${beneficiario.curp}).`);
    } else if (vinculo.metodo === 'nombre_y_fecha') {
      advertencias.push('El alumno estaba en el padrón sin CURP; se le asignó la capturada.');
    }
    if (vinculo.ambiguos.length) {
      advertencias.push(
        `Hay ${vinculo.ambiguos.length} registro(s) del padrón parecidos (ids ${vinculo.ambiguos.map((a) => a.id).join(', ')}); ` +
          'no se vincularon automáticamente para no confundir alumnos. Revise si es la misma persona.'
      );
    }
    if (reactivar) advertencias.push('El alumno estaba dado de baja; se reactivó en el padrón.');

    console.log(`[dif] Registro manual: beneficiario ${beneficiarioId} ${accion}${reactivar ? ' y reactivado' : ''} (${vinculo.metodo}) por ${req.user.email}`);
    return res.status(accion === 'creado' ? 201 : 200).json({
      accion,
      beneficiario,
      vinculacion: { metodo: vinculo.metodo, descripcion: DESCRIPCION_METODO[vinculo.metodo], reactivado: reactivar },
      advertencias,
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe un beneficiario con esa CURP' });
    throw err;
  } finally {
    conn.release();
  }
}

export async function editarFicha(req, res) {
  const [[existente]] = await pool.query('SELECT id FROM beneficiarios WHERE id = ?', [req.params.id]);
  if (!existente) return res.status(404).json({ error: 'Beneficiario no encontrado' });

  const { ficha, errores } = await prepararFicha(req.body);
  if (errores.length) {
    return res.status(422).json({ error: 'La ficha no pasó la validación; corrija los campos y vuelva a enviar', errores });
  }

  // Todas las columnas de la ficha: un campo vaciado en el modal queda en NULL.
  const completa = Object.fromEntries(COLUMNAS_FICHA.map((c) => [c, ficha[c] ?? null]));
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const anterior = await filaCompleta(conn, existente.id);
    const fila = cifrarBeneficiario(completa);
    const columnas = Object.keys(fila);
    await conn.query(
      `UPDATE beneficiarios SET ${columnas.map((c) => `${c} = ?`).join(', ')}, actualizado_en = NOW() WHERE id = ?`,
      [...columnas.map((c) => fila[c]), existente.id]
    );
    const estado = await actualizarEstado(conn, existente.id, anterior.estado_registro);
    const cambios = conEstado(diferencias(anterior, completa, COLUMNAS_FICHA), estado);
    if (Object.keys(cambios).length) {
      await registrarAuditoria(conn, actorDe(req), {
        accion: 'EDICION',
        tabla: 'beneficiarios',
        registroId: existente.id,
        detalles: { referencia: referenciaBeneficiario(completa), origen: 'edicion_ficha', cambios },
      });
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe otro beneficiario con esa CURP' });
    throw err;
  } finally {
    conn.release();
  }
  const beneficiario = await leerBeneficiario(existente.id);
  return res.json({ accion: 'actualizado', beneficiario, advertencias: [] });
}
