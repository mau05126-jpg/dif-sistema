import pool from '../db/database.js';
import {
  borrarArchivo,
  buscarDuplicadosActivos,
  describirDocumento,
  detectarTipo,
  guardarDocumento,
  sha256De,
} from '../utils/almacenDocumentos.js';
import {
  analizarFormatoRegistro,
  mapearADiccionario,
  validarFicha,
} from '../services/extraccionRegistro.js';
import { DOCUMENTOS_PADRON } from '../catalogos/tiposDocumento.js';
import { DESCRIPCION_METODO, vincularConPadron } from '../services/vinculacionPadron.js';
import { cicloEscolarDe, validarCiclo } from '../utils/cicloEscolar.js';
import { cifrarBeneficiario, descifrarBeneficiario } from '../utils/cifrado.js';
import { actorDe, diferencias, referenciaBeneficiario, registrarAuditoria } from '../services/auditoria.js';
import { actualizarEstado, conEstado } from '../services/estadoRegistro.js';
import { COLUMNAS_FICHA } from '../services/extraccionRegistro.js';

// Campos críticos de identidad y plantel. Si el OCR los leyó con confianza menor al
// umbral (85 %, ver extraccionRegistro.js) o no pasaron una regla fuerte (dígito
// verificador de RENAPO, iniciales de la CURP, catálogo de CCT), el servidor NO
// guarda hasta que el operador los confirme contra el documento o los corrija.
const CRITICOS_OCR = ['curp', 'nombre', 'apellido_paterno', 'apellido_materno', 'tutor_curp', 'tutor_nombre', 'escuela_cct'];
const comparable = (v) => String(v ?? '').trim().toUpperCase();

// POST /api/beneficiarios/registro-pdf  (multipart)
//   archivo : PDF del Expediente Integral de Registro (formato, somatometría y
//             constancias CURP del alumno y del tutor, juntos o por partes)
//   datos   : (opcional) JSON con la ficha revisada por el operador
//
// El padrón tiene UNA sola categoría (catálogo único, tiposDocumento.js): el PDF se
// guarda completo en `documentos` como Expediente Integral del ciclo escolar, ligado
// al beneficiario y a su CCT. Alta o actualización del alumno en la MISMA transacción.
const EXPEDIENTE = DOCUMENTOS_PADRON[0];

const escuelaPorCct = async (cct) => {
  const [[e]] = await pool.query('SELECT cct, nombre FROM escuelas WHERE cct = ?', [cct]);
  return e || null;
};

export async function registrarDesdePdf(req, res) {
  // Autoría: `subido_por` sale SIEMPRE del JWT verificado (req.user.id), nunca del
  // cuerpo de la petición. Se confirma que la cuenta siga existiendo: un token
  // vigente de una cuenta eliminada no debe poder registrar (ni romper la FK).
  const [[autor]] = await pool.query('SELECT id, nombre, rol FROM usuarios WHERE id = ?', [req.user?.id]);
  if (!autor) return res.status(401).json({ error: 'La sesión no corresponde a una cuenta vigente. Inicie sesión de nuevo.' });

  if (!req.file) return res.status(400).json({ error: 'Adjunte el documento en PDF' });
  if (detectarTipo(req.file.buffer)?.mime !== 'application/pdf') {
    return res.status(415).json({ error: 'Solo se aceptan archivos PDF' });
  }

  let datosOperador = {};
  if (req.body?.datos) {
    try {
      datosOperador = JSON.parse(req.body.datos);
    } catch {
      return res.status(400).json({ error: 'El campo "datos" debe ser JSON válido' });
    }
  }

  // 1. El servidor vuelve a analizar el PDF (no confía en lo que diga el cliente).
  const analisis = await analizarFormatoRegistro(req.file.buffer, { escuelaPorCct });

  // 2. Categoría única del padrón: Expediente Integral de Registro.
  const tipo = EXPEDIENTE.clave;
  const tipoDef = EXPEDIENTE;

  // 3. Plantel destino. Orden de prioridad:
  //    a) La CCT corregida a mano por el operador en la ficha (distinta a la leída del PDF):
  //       el OCR puede leer mal un dígito y el operador tiene la última palabra.
  //    b) La CCT impresa en el documento oficial, si existe en el catálogo.
  //    c) La del plantel abierto en la vista (`cct_vista`), solo como respaldo.
  //    El plantel de la vista nunca desplaza al del documento: si difieren, el
  //    expediente se reenruta al plantel resuelto aquí.
  const normalizarCct = (v) => String(v ?? '').trim().toUpperCase() || null;
  const cctVista = normalizarCct(req.body?.cct_vista);
  const cctExtraida = normalizarCct(analisis.sugerenciaFicha?.escuela_cct);
  const cctOperador = normalizarCct(datosOperador.escuela_cct);
  const escuelaDocumento = cctExtraida ? await escuelaPorCct(cctExtraida) : null;
  const advertenciasCct = [];
  let origenCct;
  const entrada = { ...analisis.sugerenciaFicha, ...datosOperador };
  if (cctOperador && cctOperador !== cctExtraida) {
    entrada.escuela_cct = cctOperador;
    origenCct = 'operador';
    if (cctExtraida) {
      advertenciasCct.push(`Se usó el CCT ${cctOperador} corregido por el operador en lugar del ${cctExtraida} leído del documento.`);
    }
  } else if (escuelaDocumento) {
    entrada.escuela_cct = escuelaDocumento.cct;
    origenCct = 'documento';
  } else {
    // Sin CCT en el PDF (o fuera de catálogo y sin corregir: la validación lo rechaza abajo).
    entrada.escuela_cct = cctOperador || cctVista || null;
    origenCct = cctOperador ? (cctOperador === cctExtraida ? 'documento' : 'operador') : cctVista ? 'vista' : null;
  }

  // Ficha = extraído + correcciones del operador (con el plantel ya resuelto), validada
  // con los requeridos del tipo.
  const { ficha, errores } = validarFicha(entrada, { requeridos: tipoDef.requeridos });

  // Ciclo escolar del expediente (por omisión, el ciclo en curso).
  const { ciclo: cicloEscolar, error: errorCiclo } = validarCiclo(req.body?.ciclo_escolar);
  if (errorCiclo) errores.push(errorCiclo);

  const curpDestino = ficha.curp;

  let escuelaDestino = null;
  if (ficha.escuela_cct) {
    escuelaDestino = escuelaDocumento?.cct === ficha.escuela_cct ? escuelaDocumento : await escuelaPorCct(ficha.escuela_cct);
    if (!escuelaDestino) errores.push(`escuela_cct: ${ficha.escuela_cct} no existe en el catálogo de escuelas`);
    else ficha.escuela_nombre = escuelaDestino.nombre; // nombre oficial del catálogo
  }

  // Si el documento pertenece a otro plantel que el abierto en la vista, se reenruta.
  const enrutamiento = {
    cctVista,
    cctDocumento: cctExtraida,
    cctDestino: escuelaDestino?.cct || null,
    escuelaDestino: escuelaDestino?.nombre || null,
    origen: origenCct,
    reenrutado: Boolean(cctVista && escuelaDestino && escuelaDestino.cct !== cctVista),
  };
  if (enrutamiento.reenrutado) {
    advertenciasCct.push(
      `El documento pertenece al plantel ${escuelaDestino.cct} (${escuelaDestino.nombre}), no al ${cctVista} abierto en la vista; ` +
        'se guardó automáticamente en la Biblioteca Digital del plantel del documento.'
    );
  }

  const cambios = ficha;

  // Lecturas OCR dudosas en campos críticos: cuentan como revisadas si el operador las
  // marcó como confirmadas (ocr_confirmados) o si cambió el valor leído.
  let confirmadosOcr = [];
  try {
    confirmadosOcr = JSON.parse(req.body?.ocr_confirmados || '[]');
  } catch {
    return res.status(400).json({ error: 'El campo "ocr_confirmados" debe ser una lista JSON' });
  }
  const pendientesOcr = (analisis.ocr?.porConfirmar || []).filter(
    (k) =>
      CRITICOS_OCR.includes(k) &&
      !(Array.isArray(confirmadosOcr) && confirmadosOcr.includes(k)) &&
      comparable(analisis.sugerenciaFicha?.[k]) === comparable(cambios[k]) &&
      comparable(cambios[k]) !== ''
  );
  for (const k of pendientesOcr) {
    const confianza = analisis.ocr.campos?.[k]?.confianza;
    errores.push(
      `${k}: lectura OCR${confianza !== undefined ? ` con ${confianza} % de confianza` : ''} sin confirmar; compárela con el documento y confírmela o corríjala`
    );
  }

  if (errores.length) {
    return res.status(422).json({
      error: 'La ficha no pasó la validación; corrija los campos y vuelva a enviar',
      errores,
      tipo,
      enrutamiento,
      checklist: analisis.checklist,
      sugerenciaFicha: analisis.sugerenciaFicha,
      requiereOcr: analisis.requiereOcr,
      pendientesOcr,
    });
  }

  const correcciones = Object.keys(datosOperador)
    .filter((k) => k in cambios && analisis.sugerenciaFicha[k] !== undefined && String(analisis.sugerenciaFicha[k]) !== String(cambios[k]))
    .map((k) => ({ campo: k, extraido: analisis.sugerenciaFicha[k], final: cambios[k] }));

  // El expediente se guarda COMPLETO en un solo archivo (aunque traiga varias partes).
  // El archivo se escribe más abajo, solo si no es un duplicado del mismo alumno.
  const sha256 = sha256De(req.file.buffer);
  let guardado = null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 4. Cruce con el padrón (Excel): CURP exacta, CURP salvo homoclave, o nombre y
    //    fecha de nacimiento; si no, nuevo ingreso. Las filas quedan bloqueadas (FOR
    //    UPDATE) hasta el commit. Si se vinculó por otra vía, la CURP del padrón se
    //    corrige con la del documento oficial (validada con su dígito verificador).
    const vinculo = await vincularConPadron(conn, { ...cambios, curp: curpDestino });
    const { existente } = vinculo;
    let beneficiarioId;
    let accion;
    let estadoTrasFicha; // estado_registro después de guardar la ficha y antes del expediente
    const columnas = Object.keys(cambios);
    // Lo que se escribe: CURP y datos del tutor cifrados, más los índices de la CURP.
    const fila = cifrarBeneficiario(cambios);
    const columnasFila = Object.keys(fila);
    const actor = actorDe(req);
    // Un alumno dado de baja que entrega su Expediente Integral válido del CICLO VIGENTE
    // vuelve a estar inscrito: se reactiva para que reaparezca en el desglose de su
    // plantel y en los buscadores. Un expediente rezagado de un ciclo anterior no
    // reactiva (solo completa el historial de ese ciclo).
    const reactivar = existente?.activo === 0 && cicloEscolar === cicloEscolarDe();
    if (existente) {
      // Solo los campos presentes en la ficha; `activo` solo cambia por la reactivación de arriba.
      const [[previa]] = await conn.query('SELECT * FROM beneficiarios WHERE id = ? FOR UPDATE', [existente.id]);
      const anterior = descifrarBeneficiario(previa);
      if (columnasFila.length || reactivar) {
        await conn.query(
          `UPDATE beneficiarios SET ${columnasFila.map((c) => `${c} = ?`).join(', ')}${columnasFila.length ? ', ' : ''}${
            reactivar ? 'activo = 1, ' : ''
          }actualizado_en = NOW() WHERE id = ?`,
          [...columnasFila.map((c) => fila[c]), existente.id]
        );
      }
      beneficiarioId = existente.id;
      accion = 'actualizado';
      // Estado tras los datos de la ficha; el expediente archivado abajo puede avanzarlo otra vez.
      const estado = await actualizarEstado(conn, beneficiarioId, anterior.estado_registro);
      estadoTrasFicha = estado ? estado.despues : anterior.estado_registro;
      const cambiosAuditados = conEstado(diferencias(anterior, cambios, COLUMNAS_FICHA), estado);
      if (reactivar) cambiosAuditados.activo = { antes: '0', despues: '1' };
      if (Object.keys(cambiosAuditados).length) {
        await registrarAuditoria(conn, actor, {
          accion: reactivar ? 'REACTIVACION' : 'EDICION',
          tabla: 'beneficiarios',
          registroId: beneficiarioId,
          detalles: {
            referencia: referenciaBeneficiario({ ...anterior, ...cambios }),
            origen: 'registro_pdf',
            vinculacion: vinculo.metodo,
            ciclo_escolar: cicloEscolar,
            correccionesOperador: correcciones.map((c) => c.campo),
            cambios: cambiosAuditados,
          },
        });
      }
    } else {
      const [r] = await conn.query(
        `INSERT INTO beneficiarios (${columnasFila.join(', ')}) VALUES (${columnasFila.map(() => '?').join(', ')})`,
        columnasFila.map((c) => fila[c])
      );
      beneficiarioId = r.insertId;
      accion = 'creado';
      const estado = await actualizarEstado(conn, beneficiarioId);
      estadoTrasFicha = estado?.despues;
      await registrarAuditoria(conn, actor, {
        accion: 'ALTA',
        tabla: 'beneficiarios',
        registroId: beneficiarioId,
        detalles: {
          referencia: referenciaBeneficiario(cambios),
          origen: 'registro_pdf',
          ciclo_escolar: cicloEscolar,
          correccionesOperador: correcciones.map((c) => c.campo),
          cambios: conEstado(diferencias({}, cambios, COLUMNAS_FICHA), estado),
        },
      });
    }

    // 5. Expediente: un Expediente Integral vigente por alumno y CICLO ESCOLAR (el anterior
    //    del mismo ciclo queda como historial; los de otros ciclos no se tocan).
    //    El archivo queda ligado al plantel resuelto arriba (el del documento, si lo trae);
    //    sin CCT en ningún lado, se conserva el plantel que ya tenía el alumno.
    const cctPrevio = existente?.escuela_cct && (await escuelaPorCct(existente.escuela_cct)) ? existente.escuela_cct : null;
    const cctValido = escuelaDestino?.cct || cctPrevio;
    if (!enrutamiento.cctDestino && cctValido) {
      enrutamiento.cctDestino = cctValido;
      enrutamiento.origen = 'expediente';
      enrutamiento.reenrutado = Boolean(cctVista && cctValido !== cctVista);
    }

    // 6. Duplicados por contenido (SHA-256), ya con el alumno bloqueado (FOR UPDATE):
    //    - Mismo PDF activo en el expediente del alumno → no se archiva otra vez; la
    //      ficha sí se actualiza (el operador pudo corregir datos releyendo el mismo PDF).
    //    - Mismo PDF activo solo en la Biblioteca del plantel (sin alumno) → se archiva
    //      ligado al alumno y se avisa de la copia suelta del plantel.
    const advertenciasDuplicado = [];
    const duplicados = await buscarDuplicadosActivos(conn, sha256, {
      beneficiarioId: existente ? beneficiarioId : null,
      escuelaCct: cctValido,
    });
    const delAlumno = existente ? duplicados.find((x) => x.beneficiario_id === beneficiarioId) : null;
    const delPlantel = duplicados.filter((x) => x.beneficiario_id !== beneficiarioId);
    let documento;
    if (delAlumno) {
      advertenciasDuplicado.push(
        `Este PDF ya estaba en el expediente del alumno como ${describirDocumento(delAlumno)}; no se volvió a archivar. ` +
          'Los datos de la ficha sí se actualizaron.'
      );
      documento = {
        id: delAlumno.id,
        categoria: delAlumno.categoria,
        ciclo_escolar: delAlumno.ciclo_escolar,
        escuela_cct: delAlumno.escuela_cct,
        sha256,
        subido_por: { id: delAlumno.subido_por, nombre: delAlumno.subido_por_nombre, rol: delAlumno.subido_por_rol },
        duplicado: true,
      };
    } else {
      guardado = await guardarDocumento(req.file.buffer);
      await conn.query(
        'UPDATE documentos SET activo = 0 WHERE beneficiario_id = ? AND categoria = ? AND ciclo_escolar = ? AND activo = 1',
        [beneficiarioId, tipo, cicloEscolar]
      );
      const partes = analisis.clasificacion.componentes?.length ? analisis.clasificacion.componentes : [];
      const contiene = partes.length ? ` · contiene: ${partes.map((p) => p.etiqueta).join(', ')}` : '';
      const [d] = await conn.query(
        `INSERT INTO documentos (beneficiario_id, escuela_cct, categoria, ciclo_escolar, nombre_original, descripcion, archivo, mime,
                                 tamano_bytes, sha256, subido_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [beneficiarioId, cctValido, tipo, cicloEscolar, (req.file.originalname || 'documento.pdf').slice(0, 255),
          `${tipoDef.numero}. ${tipoDef.etiqueta} (registro por PDF${contiene})`.slice(0, 255),
          guardado.archivo, guardado.mime, guardado.tamano_bytes, guardado.sha256, autor.id]
      );
      // Con el expediente del ciclo vigente el alumno puede pasar a "documentación entregada".
      const estadoPorExpediente = await actualizarEstado(conn, beneficiarioId, estadoTrasFicha);
      await registrarAuditoria(conn, actor, {
        accion: 'ALTA',
        tabla: 'documentos',
        registroId: d.insertId,
        detalles: {
          referencia: (req.file.originalname || 'documento.pdf').slice(0, 255),
          beneficiario_id: beneficiarioId,
          escuela_cct: cctValido,
          categoria: tipo,
          ciclo_escolar: cicloEscolar,
          sha256: guardado.sha256,
          origen: 'registro_pdf',
          ...(estadoPorExpediente ? { estado_beneficiario: estadoPorExpediente } : {}),
        },
      });
      documento = {
        id: d.insertId,
        categoria: tipo,
        ciclo_escolar: cicloEscolar,
        escuela_cct: cctValido,
        sha256: guardado.sha256,
        subido_por: { id: autor.id, nombre: autor.nombre, rol: autor.rol },
        duplicado: false,
      };
      if (delPlantel.length) {
        advertenciasDuplicado.push(
          `El mismo PDF ya estaba en la Biblioteca del plantel ${cctValido} como ${delPlantel.map(describirDocumento).join(', ')}. ` +
            'Se archivó ligado al alumno; puede quitar la copia suelta del plantel para no duplicarla.'
        );
      }
    }
    await conn.commit();

    const beneficiario = descifrarBeneficiario((await pool.query('SELECT * FROM beneficiarios WHERE id = ?', [beneficiarioId]))[0][0]);
    // Plantel con su turno y nivel (catálogo del padrón), para confirmar a qué escuela quedó ligado.
    const [[plantel]] = beneficiario.escuela_cct
      ? await pool.query('SELECT cct, nombre, turno, nivel, localidad FROM escuelas WHERE cct = ?', [beneficiario.escuela_cct])
      : [[null]];
    const vinculacion = {
      metodo: vinculo.metodo,
      descripcion: DESCRIPCION_METODO[vinculo.metodo],
      nuevoIngreso: vinculo.metodo === 'nuevo_ingreso',
      curpAnterior: vinculo.curpAnterior && vinculo.curpAnterior !== beneficiario.curp ? vinculo.curpAnterior : null,
      escuela: plantel || null,
      // Visible de inmediato en el buscador y en el desglose del plantel solo si está activo.
      activo: beneficiario.activo === 1,
      reactivado: reactivar,
    };
    const advertenciasVinculo = [];
    if (vinculacion.curpAnterior) {
      advertenciasVinculo.push(
        `En el padrón el alumno tenía la CURP ${vinculacion.curpAnterior}; se corrigió con la del documento oficial (${beneficiario.curp}).`
      );
    } else if (vinculo.metodo === 'nombre_y_fecha') {
      advertenciasVinculo.push('El alumno estaba en el padrón sin CURP; se le asignó la del documento oficial.');
    }
    if (vinculo.ambiguos.length) {
      advertenciasVinculo.push(
        `Hay ${vinculo.ambiguos.length} registro(s) del padrón parecidos (ids ${vinculo.ambiguos.map((a) => a.id).join(', ')}); ` +
          'no se vincularon automáticamente para no confundir alumnos. Revise si es la misma persona.'
      );
    }
    console.log(
      `[dif] Registro por PDF (${tipo}): beneficiario ${beneficiarioId} ${accion}${reactivar ? ' y reactivado' : ''} (${vinculo.metodo}) por ${req.user.email} ` +
        `(documento ${documento.id}${documento.duplicado ? ' ya existente, no se archivó de nuevo' : ''} → plantel ${cctValido || 'sin CCT'}` +
        `${enrutamiento.reenrutado ? `, reenrutado desde ${cctVista}` : ''}, ${correcciones.length} corrección(es) del operador)`
    );
    return res.status(accion === 'creado' ? 201 : 200).json({
      accion,
      tipo: { clave: tipo, numero: tipoDef.numero, etiqueta: `${tipoDef.numero}. ${tipoDef.etiqueta}` },
      camposActualizados: columnas,
      beneficiario,
      mapeoDiccionario: mapearADiccionario(beneficiario),
      documento,
      // Partes reconocidas dentro del expediente (con páginas si era un PDF integral).
      componentes: analisis.clasificacion.componentes || [],
      correcciones,
      // Plantel al que quedó ligado el expediente y si se desvió del abierto en la vista.
      enrutamiento,
      // Cómo se cruzó con el padrón (CURP, homoclave, nombre y fecha, o nuevo ingreso) y su plantel.
      vinculacion,
      advertencias: [
        ...analisis.advertencias,
        ...advertenciasCct,
        ...advertenciasDuplicado,
        ...advertenciasVinculo,
        ...(reactivar
          ? [`El alumno estaba dado de baja; se reactivó en el padrón al registrar su expediente del ciclo vigente ${cicloEscolar}.`]
          : existente?.activo === 0
            ? [`El alumno está dado de baja; el expediente del ciclo ${cicloEscolar} (anterior al vigente) no lo reactiva.`]
            : []),
      ],
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (guardado) await borrarArchivo(guardado.archivo); // sin fila no debe quedar archivo huérfano
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ya existe un beneficiario con esa CURP' });
    throw err;
  } finally {
    conn.release();
  }
}
