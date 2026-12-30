import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout from '../components/AppLayout.jsx';

// Registro de beneficiario a partir del "Formato de Registro de Posible Persona
// Beneficiaria" (o la constancia CURP) en PDF:
//   1. Subir → POST /documentos/analizar-registro (no guarda nada).
//   2. Revisar el checklist y corregir la ficha propuesta.
//   3. Confirmar → POST /beneficiarios/registro-pdf: el servidor vuelve a analizar,
//      valida y guarda el beneficiario + el PDF en su expediente (una transacción).
// Solo Admin y Operador llegan aquí (ManagerRoute); el backend lo exige de nuevo.

const MAX_MB = 20;

// Campos editables = columnas físicas de `beneficiarios` (mismas de sugerenciaFicha).
const SECCIONES = [
  {
    id: 'alumno',
    titulo: 'Datos del alumno',
    icono: 'child_care',
    campos: [
      { key: 'nombre', label: 'Nombre(s)', required: true },
      { key: 'apellido_paterno', label: 'Primer apellido', required: true },
      { key: 'apellido_materno', label: 'Segundo apellido' },
      { key: 'curp', label: 'CURP del alumno', required: true, mono: true, maxLength: 18, upper: true },
      { key: 'fecha_nacimiento', label: 'Fecha de nacimiento', type: 'date' },
      { key: 'genero', label: 'Género', type: 'select', opciones: ['Masculino', 'Femenino'] },
    ],
  },
  {
    id: 'domicilio',
    titulo: 'Domicilio del alumno',
    icono: 'home',
    campos: [
      { key: 'direccion', label: 'Dirección (calle, número, colonia / barrio, C.P.)', upper: true, maxLength: 255, ancho: true },
      { key: 'municipio', label: 'Municipio', upper: true, maxLength: 255 },
    ],
  },
  {
    id: 'escuela',
    titulo: 'Escuela y somatometría',
    icono: 'school',
    campos: [
      { key: 'escuela_cct', label: 'CCT de la escuela', mono: true, maxLength: 10, upper: true, lista: 'lista-cct' },
      { key: 'grado', label: 'Grado', type: 'select', opciones: ['1', '2', '3', '4', '5', '6'] },
      { key: 'grupo', label: 'Grupo', maxLength: 2, upper: true },
      { key: 'peso', label: 'Peso (kg)', type: 'number', step: '0.1', mono: true },
      { key: 'talla', label: 'Talla (cm)', type: 'number', step: '0.1', mono: true },
    ],
  },
  {
    id: 'tutor',
    titulo: 'Padre, madre o tutor',
    icono: 'family_restroom',
    campos: [
      { key: 'tutor_nombre', label: 'Nombre completo del tutor' },
      { key: 'tutor_curp', label: 'CURP del tutor', mono: true, maxLength: 18, upper: true },
      { key: 'tutor_telefono', label: 'Teléfono del tutor (10 dígitos)', mono: true, maxLength: 10, inputMode: 'numeric' },
    ],
  },
];
const TODOS_LOS_CAMPOS = SECCIONES.flatMap((s) => s.campos.map((c) => c.key));
// Identidad del alumno y del tutor, y plantel: una lectura OCR dudosa aquí bloquea el guardado.
const CRITICOS_OCR = ['curp', 'nombre', 'apellido_paterno', 'apellido_materno', 'tutor_curp', 'tutor_nombre', 'escuela_cct'];

// Secciones de la ficha del Expediente Integral de Registro (única categoría del padrón).
const SECCIONES_FICHA = ['alumno', 'domicilio', 'escuela', 'tutor'];

const ETIQUETA_CAMPO = {
  nombre: 'Nombre(s)',
  apellido_paterno: 'Primer apellido',
  curp: 'CURP del alumno',
  tutor_curp: 'CURP del tutor',
  tutor_nombre: 'Nombre del tutor',
  peso: 'Peso',
  talla: 'Talla',
};
const FICHA_VACIA = Object.fromEntries(TODOS_LOS_CAMPOS.map((k) => [k, '']));

// Qué campo del formulario corresponde a cada renglón del checklist.
const CAMPO_DEL_CHECK = {
  curp_alumno: 'curp',
  nombre_alumno: 'nombre',
  curp_tutor: 'tutor_curp',
  nombre_tutor: 'tutor_nombre',
  escuela_cct: 'escuela_cct',
  peso: 'peso',
  talla: 'talla',
  domicilio: 'direccion',
  grado: 'grado',
  tutor_telefono: 'tutor_telefono',
};

// Parte del expediente donde el operador coteja cada campo, en orden de preferencia.
// Al enfocar un campo de la ficha, el visor salta a la primera página de esa parte.
const PARTE_DEL_CAMPO = {
  curp: ['constancia_curp_alumno', 'formato_registro'],
  fecha_nacimiento: ['constancia_curp_alumno', 'formato_registro'],
  genero: ['constancia_curp_alumno', 'formato_registro'],
  tutor_curp: ['constancia_curp_tutor', 'formato_registro'],
  peso: ['cedula_padron', 'formato_registro'],
  talla: ['cedula_padron', 'formato_registro'],
};

function paginaDelCampo(campo, componentes = []) {
  for (const clave of PARTE_DEL_CAMPO[campo] || ['formato_registro']) {
    const parte = componentes.find((p) => p.clave === clave && p.paginas?.length);
    if (parte) return { pagina: Math.min(...parte.paginas), etiqueta: parte.etiqueta };
  }
  return null;
}

// Visor y ficha lado a lado desde lg (1024 px de ventana). Se mide la VENTANA, no la
// pantalla: una laptop de 1366 px con escalado de Windows al 125 % deja ~1093 px, así
// que con xl (1280) el visor quedaba debajo y había que reducir el zoom para verlo.
// Parámetros del visor nativo: ajustar la página al ancho del panel (Chrome/Edge
// usan `view=FitH`; Firefox, `zoom=page-width`), sin depender del zoom del navegador.
// Sin panel de miniaturas (`navpanes=0` en Chrome/Edge, `pagemode=none` en Firefox): la página
// usa todo el ancho de la columna.
const AJUSTE_VISOR = 'navpanes=0&pagemode=none&zoom=page-width&view=FitH';

const ESTADO_CHECK = {
  ok: { icono: 'check_circle', color: 'text-status-success', fondo: 'bg-status-success/10', texto: 'Verificado' },
  revisar: { icono: 'error', color: 'text-status-warning', fondo: 'bg-tertiary-fixed/40', texto: 'Revisar' },
  no_encontrado: { icono: 'help', color: 'text-on-surface-variant', fondo: 'bg-surface-container', texto: 'No encontrado' },
};

// Dígito verificador de la CURP (misma regla que el backend) para avisar al teclear.
const DIC_CURP = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';
function curpValida(curp) {
  if (!/^[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{5}[A-Z\d]\d$/.test(curp)) return false;
  let suma = 0;
  for (let i = 0; i < 17; i += 1) suma += DIC_CURP.indexOf(curp[i]) * (18 - i);
  return (10 - (suma % 10)) % 10 === Number(curp[17]);
}

function aTexto(v) {
  return v === null || v === undefined ? '' : String(v);
}

// Error del backend "campo: mensaje" -> { campo: mensaje }
function erroresPorCampo(errores = []) {
  return Object.fromEntries(
    errores.map((e) => {
      const i = e.indexOf(':');
      return i > 0 ? [e.slice(0, i).trim(), e.slice(i + 1).trim()] : ['_general', e];
    })
  );
}

export default function RegistroPdf() {
  const [archivo, setArchivo] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [verPdf, setVerPdf] = useState(false);
  // Página del PDF que muestra el visor (sigue al campo enfocado en la ficha).
  const [visor, setVisor] = useState({ pagina: 1, etiqueta: null });
  const [fase, setFase] = useState('inicio'); // inicio | analizando | revision | guardando | listo
  const [progreso, setProgreso] = useState(0);
  const [analisis, setAnalisis] = useState(null);
  const [ficha, setFicha] = useState(FICHA_VACIA);
  const [extraida, setExtraida] = useState(FICHA_VACIA);
  const [errores, setErrores] = useState({});
  const [errorGeneral, setErrorGeneral] = useState('');
  const [resultado, setResultado] = useState(null);
  const [escuelas, setEscuelas] = useState([]);
  const [dragActive, setDragActive] = useState(false);
  const [catalogo, setCatalogo] = useState(null);
  const inputRef = useRef(null);

  // Llegada desde la Biblioteca Digital de un plantel: ?cct=…&ciclo=… y los PDF
  // elegidos allá en el estado de navegación (se procesan en cola, uno por alumno).
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const origen = { cct: (searchParams.get('cct') || '').toUpperCase(), ciclo: searchParams.get('ciclo') || '' };
  const [cola, setCola] = useState([]);
  // Ciclo destino: el vigente, salvo que se llegue desde un ciclo histórico admitido
  // de la Biblioteca (?ciclo=, expedientes rezagados).
  const cicloDestino = catalogo?.ciclosHistoricos?.includes(origen.ciclo) ? origen.ciclo : catalogo?.cicloActual || '';
  const destinoHistorico = Boolean(catalogo?.cicloActual) && cicloDestino !== catalogo.cicloActual;
  const [confirmadosOcr, setConfirmadosOcr] = useState([]);
  const colaIniciada = useRef(false);

  useEffect(() => {
    client
      .get('/escuelas')
      .then((r) => setEscuelas(r.data))
      .catch(() => {});
    // Catálogo único: las mismas 4 opciones oficiales que el selector por CCT.
    client
      .get('/documentos/catalogo')
      .then((r) => setCatalogo(r.data))
      .catch(() => setCatalogo({ padron: [] }));
  }, []);

  // Única categoría del padrón (catálogo único del backend).
  const tipoDef = catalogo?.padron[0] || null;

  // Vista previa local del PDF (sin pasar por el servidor); se libera al cambiar.
  useEffect(() => {
    if (!archivo) return undefined;
    const url = URL.createObjectURL(archivo);
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [archivo]);

  const escuelaPorCct = useMemo(() => new Map(escuelas.map((e) => [e.cct, e])), [escuelas]);

  // Escaneo: si el OCR leyó el formato, el cursor va al primer campo por confirmar;
  // si no leyó nada, a "Nombre(s)" para capturar. Una sola vez por análisis, para no
  // robar el foco si el guardado devuelve errores.
  const leidoPorOcr = Boolean(analisis?.ocr?.camposLeidos);
  const capturaManual = Boolean(analisis?.requiereOcr) && !leidoPorOcr;
  const focoAplicado = useRef(null);
  useEffect(() => {
    if (fase !== 'revision' || !analisis?.requiereOcr || focoAplicado.current === analisis) return;
    focoAplicado.current = analisis;
    const primero = (analisis.ocr?.porConfirmar || []).find((k) => document.getElementById(`campo-${k}`));
    requestAnimationFrame(() => document.getElementById(`campo-${leidoPorOcr ? primero || 'nombre' : 'nombre'}`)?.focus());
  }, [fase, analisis, leidoPorOcr]);

  useEffect(() => {
    const archivos = location.state?.archivos;
    if (colaIniciada.current || !archivos?.length) return;
    colaIniciada.current = true;
    const [primero, ...resto] = archivos;
    setCola(resto);
    // Se limpia el estado de navegación para que un "recargar" no vuelva a encolarlos.
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    elegirArchivo(primero);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function siguienteDeLaCola() {
    const [siguiente, ...resto] = cola;
    setCola(resto);
    reiniciar();
    elegirArchivo(siguiente);
  }

  function reiniciar() {
    setArchivo(null);
    setPdfUrl(null);
    setVerPdf(false);
    setVisor({ pagina: 1, etiqueta: null });
    setFase('inicio');
    setAnalisis(null);
    setFicha(FICHA_VACIA);
    setExtraida(FICHA_VACIA);
    setErrores({});
    setErrorGeneral('');
    setResultado(null);
    setConfirmadosOcr([]);
  }

  async function elegirArchivo(file) {
    if (!file) return;
    setErrorGeneral('');
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      setErrorGeneral('Seleccione un archivo PDF.');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setErrorGeneral(`El archivo excede el límite de ${MAX_MB} MB.`);
      return;
    }
    setArchivo(file);
    setResultado(null);
    setErrores({});
    setConfirmadosOcr([]);
    setFase('analizando');
    setProgreso(0);
    const fd = new FormData();
    fd.append('archivo', file);
    try {
      const { data } = await client.post('/documentos/analizar-registro', fd, {
        onUploadProgress: (e) => e.total && setProgreso(Math.round((e.loaded / e.total) * 100)),
      });
      const propuesta = { ...FICHA_VACIA };
      for (const k of TODOS_LOS_CAMPOS) propuesta[k] = aTexto(data.sugerenciaFicha?.[k]);
      setAnalisis(data);
      setExtraida(propuesta);
      // Desde la biblioteca de un plantel: si el PDF no trae CCT se propone el del plantel.
      // Si trae otro distinto, se propone el del documento oficial (el aviso de abajo
      // indica que el expediente se guardará en ese plantel). El operador puede corregirlo.
      const ficha0 = { ...propuesta };
      if (origen.cct && !ficha0.escuela_cct) ficha0.escuela_cct = origen.cct;
      setFicha(ficha0);
      // El visor se abre siempre al llegar a la revisión (escaneo o PDF digital), para
      // cotejar la ficha con el documento sin pasos extra; el operador puede ocultarlo.
      setVisor({ pagina: 1, etiqueta: null });
      setVerPdf(true);
      setFase('revision');
    } catch (err) {
      setErrorGeneral(err.response?.data?.error || 'No se pudo analizar el PDF.');
      setFase('inicio');
      setArchivo(null);
    }
  }

  // Sincronía ficha → visor: al entrar a un campo, el visor va a la página de la parte
  // del expediente donde está ese dato (solo si cambia, para no recargar el visor).
  function sincronizarVisor(e) {
    const campo = e.target?.id?.startsWith('campo-') ? e.target.id.slice(6) : null;
    const destino = campo && paginaDelCampo(campo, analisis?.clasificacion?.componentes);
    if (destino) setVisor((v) => (v.pagina === destino.pagina ? v : destino));
  }

  function setCampo(key, valor, upper) {
    setFicha((f) => ({ ...f, [key]: upper ? valor.toUpperCase() : valor }));
    setErrores((e) => ({ ...e, [key]: undefined }));
  }

  // Validación inmediata en el navegador (el servidor vuelve a validar todo).
  const avisos = useMemo(() => {
    const a = {};
    if (ficha.curp && ficha.curp.length === 18 && !curpValida(ficha.curp)) a.curp = 'Dígito verificador o formato incorrecto';
    if (ficha.tutor_curp && ficha.tutor_curp.length === 18 && !curpValida(ficha.tutor_curp)) {
      a.tutor_curp = 'Dígito verificador o formato incorrecto';
    }
    if (ficha.curp && ficha.tutor_curp && ficha.curp === ficha.tutor_curp) a.tutor_curp = 'No puede ser igual a la del alumno';
    if (ficha.escuela_cct && ficha.escuela_cct.length === 10 && escuelas.length && !escuelaPorCct.has(ficha.escuela_cct)) {
      a.escuela_cct = 'No existe en el catálogo de escuelas';
    }
    if (ficha.escuela_cct && !/^\d{2}[A-Z]{3}\d{4}[A-Z]$/.test(ficha.escuela_cct)) {
      a.escuela_cct = '10 caracteres: 2 dígitos, 3 letras, 4 dígitos y 1 letra (ej. 15DPB0051E)';
    }
    // Preescolar y secundaria tienen 3 grados; primaria, 6.
    const nivel = escuelaPorCct.get(ficha.escuela_cct)?.nivel;
    if (ficha.grado && /preescolar|secundaria/i.test(nivel || '') && Number(ficha.grado) > 3) a.grado = `${nivel} solo tiene 3 grados`;
    if (ficha.tutor_telefono && !/^\d{10}$/.test(ficha.tutor_telefono)) a.tutor_telefono = 'Debe tener 10 dígitos';
    const kg = Number(ficha.peso);
    if (ficha.peso !== '' && (Number.isNaN(kg) || kg < 8 || kg > 150)) a.peso = 'Entre 8 y 150 kg';
    const cm = Number(ficha.talla);
    if (ficha.talla !== '' && (Number.isNaN(cm) || cm < 50 || cm > 220)) a.talla = 'Entre 50 y 220 cm';
    return a;
  }, [ficha, escuelas.length, escuelaPorCct]);

  // Obligatorios del Expediente Integral (catálogo único).
  const faltantes = (tipoDef?.requeridos || ['curp', 'nombre', 'apellido_paterno'])
    .filter((k) => !String(ficha[k] ?? '').trim())
    .map((k) => ETIQUETA_CAMPO[k] || k);
  const faltanRequeridos = faltantes.length > 0;
  const editados = TODOS_LOS_CAMPOS.filter((k) => extraida[k] !== '' && ficha[k] !== extraida[k]);
  const porConfirmarOcr = (analisis?.ocr?.porConfirmar || []).filter(
    // Un municipio ilegible no se precarga (queda vacío), pero se resalta igual.
    (k) => (extraida[k] !== '' || analisis.ocr.campos?.[k]?.motivo === 'ilegible') && ficha[k] === extraida[k] && !confirmadosOcr.includes(k)
  );
  // Campos críticos (identidad y plantel) leídos con confianza menor al 85 % o que no
  // pasaron una regla fuerte: el servidor no guarda hasta que se confirmen o corrijan
  // (CRITICOS_OCR en registroPdfController.js). Los demás solo se advierten.
  const pendientesCriticos = porConfirmarOcr.filter((k) => CRITICOS_OCR.includes(k));

  async function confirmar() {
    if (!archivo || faltanRequeridos || pendientesCriticos.length || fase === 'guardando') return;
    setFase('guardando');
    setErrores({});
    setErrorGeneral('');
    const fd = new FormData();
    fd.append('archivo', archivo);
    if (cicloDestino) fd.append('ciclo_escolar', cicloDestino);
    // Plantel abierto en la vista: solo referencia; el servidor da prioridad a la CCT del PDF.
    if (origen.cct) fd.append('cct_vista', origen.cct);
    fd.append('datos', JSON.stringify(ficha));
    // Lecturas OCR revisadas: las confirmadas con el botón y las que el operador corrigió.
    fd.append('ocr_confirmados', JSON.stringify([...new Set([...confirmadosOcr, ...editados])]));
    try {
      const { data } = await client.post('/beneficiarios/registro-pdf', fd);
      setResultado(data);
      setFase('listo');
    } catch (err) {
      const d = err.response?.data;
      const porCampo = erroresPorCampo(d?.errores);
      setErrores(porCampo);
      setErrorGeneral(d?.errores?.length ? 'Corrija los campos marcados y vuelva a confirmar.' : d?.error || 'No se pudo guardar el registro.');
      setFase('revision');
      // El cursor va al primer campo con error, para corregir sin buscarlo.
      const primero = Object.keys(porCampo).find((k) => k !== '_general');
      if (primero) {
        requestAnimationFrame(() => document.getElementById(`campo-${primero}`)?.focus());
      }
    }
  }

  const escuelaSeleccionada = escuelaPorCct.get(ficha.escuela_cct);
  // CCT impresa en el documento: es la propuesta principal, pero el campo sigue
  // editable para que el operador la corrija (p. ej. un dígito mal leído por el OCR).
  const cctDocumento = extraida.escuela_cct || '';
  // Plantel donde se guardará el expediente si difiere del abierto en la Biblioteca.
  const avisoCct =
    fase === 'revision' && origen.cct && ficha.escuela_cct && ficha.escuela_cct !== origen.cct
      ? ficha.escuela_cct === cctDocumento
        ? `El documento oficial indica el plantel ${ficha.escuela_cct}, no el ${origen.cct} abierto en la Biblioteca. ` +
          `Al guardar, el expediente se registrará en el plantel ${ficha.escuela_cct}. Si la CCT es incorrecta, corríjala en la ficha.`
        : `El expediente se registrará en el plantel ${ficha.escuela_cct} capturado en la ficha, no en el ${origen.cct} abierto en la Biblioteca.`
      : '';
  const cctBiblioteca = resultado?.enrutamiento?.cctDestino || origen.cct;
  // Criterios del Expediente Integral (catálogo único).
  const criterios = tipoDef?.criterios || [];
  const checklistTipo = analisis ? analisis.checklist.filter((c) => criterios.includes(c.campo)) : [];

  return (
    <AppLayout>
      <div className="flex w-full flex-col gap-space-lg">
        {/* Encabezado */}
        <div className="flex flex-col justify-between gap-space-md rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up md:flex-row md:items-center">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-space-xs font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              {origen.cct ? (
                <Link
                  to={`/escuelas?cct=${encodeURIComponent(origen.cct)}${origen.ciclo ? `&ciclo=${encodeURIComponent(origen.ciclo)}` : ''}#repositorio`}
                  className="inline-flex items-center text-on-surface-variant no-underline hover:text-primary-container"
                >
                  Biblioteca Digital · {origen.cct}
                </Link>
              ) : (
                <Link to="/beneficiarios" className="inline-flex items-center text-on-surface-variant no-underline hover:text-primary-container">
                  Beneficiarios
                </Link>
              )}
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span className="font-semibold text-primary">Registro por PDF</span>
            </div>
            <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary-container">Registro por Formato PDF</h1>
            <p className="max-w-3xl font-body-md text-body-md text-on-surface-variant">
              Suba el Expediente Integral de Registro del alumno (formato, somatometría y constancias CURP del alumno y del
              tutor). El sistema reconoce cada parte, propone los datos, usted los revisa y al confirmar se guardan en el padrón
              junto con el PDF completo en su expediente.
            </p>
          </div>
          <Pasos fase={fase} />
        </div>

        {origen.cct && (
          <div className="flex flex-wrap items-center gap-space-sm rounded bg-primary-fixed/30 px-space-md py-space-sm font-body-sm text-body-sm text-on-surface">
            <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-primary-container">folder_special</span>
            <span>
              Registrando en la Biblioteca Digital del plantel <strong>{origen.cct}</strong>
              {cicloDestino && (
                <>
                  {' '}· {destinoHistorico ? 'ciclo histórico' : 'ciclo vigente'} <strong>{cicloDestino}</strong>
                  {destinoHistorico && ' (expediente rezagado)'}
                </>
              )}
            </span>
            {cola.length > 0 && (
              <span className="ml-auto rounded-full bg-pure-white px-space-sm py-0.5 font-label-sm text-label-sm text-primary-container">
                {cola.length} PDF en cola
              </span>
            )}
          </div>
        )}

        {avisoCct && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-warning bg-tertiary-fixed/30 px-space-md py-space-sm font-body-sm text-body-sm text-on-surface"
          >
            <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[18px] text-status-warning">warning</span>
            <span>{avisoCct}</span>
          </div>
        )}

        {errorGeneral && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-danger bg-error-container px-space-md py-space-sm font-body-sm text-body-sm font-medium text-on-error-container"
          >
            <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[18px]">error</span>
            <span>{errorGeneral}</span>
          </div>
        )}

        {/* Paso 1: subir */}
        {(fase === 'inicio' || fase === 'analizando') && (
          <div className="rounded bg-pure-white p-space-lg shadow-sm">
            <div
              role="button"
              tabIndex={0}
              aria-label="Seleccionar formato de registro en PDF"
              aria-busy={fase === 'analizando'}
              onClick={() => fase === 'inicio' && inputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && fase === 'inicio') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (fase === 'inicio') elegirArchivo(e.dataTransfer.files?.[0]);
              }}
              className={`flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-space-lg text-center transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                dragActive ? 'border-primary-container bg-primary-fixed/20' : 'border-border-strong bg-surface-container-low'
              } ${fase === 'inicio' ? 'cursor-pointer hover:border-primary-container' : 'cursor-wait'}`}
            >
              {fase === 'analizando' ? (
                <>
                  <span aria-hidden="true" className="material-symbols-outlined text-[40px] text-primary-container motion-safe:animate-spin">
                    progress_activity
                  </span>
                  <p className="font-label-md text-label-md font-semibold text-on-surface">
                    {progreso < 100 ? `Subiendo ${archivo?.name}… ${progreso}%` : 'Analizando el contenido del PDF…'}
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {progreso < 100 ? '\u00a0' : 'Si es un escaneo, el reconocimiento de texto (OCR) tarda unos segundos por página.'}
                  </p>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="material-symbols-outlined text-[44px] text-primary-container">document_scanner</span>
                  <p className="font-label-md text-label-md font-semibold text-on-surface">
                    Arrastre aquí el formato en PDF o haga clic para seleccionarlo
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    PDF de hasta {MAX_MB} MB. Formatos llenados en computadora o escaneados (el formato oficial del DIFEM se lee con OCR). Escanee a 300 dpi y no comprima el PDF.
                  </p>
                </>
              )}
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                elegirArchivo(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        )}

        {/* Paso 2: checklist + ficha */}
        {(fase === 'revision' || fase === 'guardando') && analisis && (
          <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-12">
            {/* Visor (izquierda) y ficha (derecha): con el visor abierto, la columna queda fija
                mientras se recorre la ficha; el checklist sigue debajo, con su propio scroll. */}
            <aside
              className={`flex min-w-0 flex-col gap-space-md lg:col-span-7 ${
                verPdf ? 'lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-contain' : ''
              }`}
            >
              {/* shrink-0: la columna tiene alto máximo y scroll propio; sin esto, flex encoge
                  el visor (overflow-hidden lo deja llegar a 0) para hacer caber el checklist. */}
              {verPdf && pdfUrl && (
                <div className="flex shrink-0 flex-col overflow-hidden rounded bg-pure-white shadow-sm">
                  <div className="flex flex-wrap items-center gap-1 border-0 border-b border-solid border-border-subtle px-space-sm py-1.5 font-body-sm text-[12px] text-on-surface-variant">
                    <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-primary-container">sync_alt</span>
                    <span aria-live="polite">
                      Pág. <strong className="text-on-surface">{visor.pagina}</strong>
                      {visor.etiqueta && <> · {visor.etiqueta}</>}
                    </span>
                    {analisis.clasificacion?.componentes?.some((p) => p.paginas?.length) && (
                      <span className="ml-auto flex flex-wrap gap-1">
                        {analisis.clasificacion.componentes
                          .filter((p) => p.paginas?.length)
                          .map((p) => {
                            const pagina = Math.min(...p.paginas);
                            return (
                              <button
                                key={p.clave}
                                type="button"
                                onClick={() => setVisor({ pagina, etiqueta: p.etiqueta })}
                                aria-pressed={visor.pagina === pagina}
                                title={`${p.etiqueta} (pág. ${p.paginas.join(', ')})`}
                                className={`rounded px-1.5 py-0.5 font-label-sm text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                                  visor.pagina === pagina ? 'bg-primary-container text-on-primary' : 'bg-surface-container-low text-primary hover:bg-surface-container'
                                }`}
                              >
                                pág. {pagina}
                              </button>
                            );
                          })}
                      </span>
                    )}
                  </div>
                  <div className="h-[80vh] min-h-[480px] w-full lg:h-[calc(100vh-9rem)]">
                    {/* `key` fuerza al visor nativo a navegar: cambiar solo el #page no siempre lo hace. */}
                    <iframe
                      key={`${pdfUrl}#${visor.pagina}`}
                      src={`${pdfUrl}#page=${visor.pagina}&${AJUSTE_VISOR}`}
                      title={capturaManual ? 'Documento escaneado para transcribir' : leidoPorOcr ? 'Documento escaneado para cotejar' : 'Documento PDF'}
                      className="h-full w-full border-0"
                    />
                  </div>
                </div>
              )}

              <div className="flex shrink-0 flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm">
                <div className="flex items-start justify-between gap-space-sm">
                  <div className="flex min-w-0 items-center gap-space-sm">
                    <span aria-hidden="true" className="material-symbols-outlined text-[28px] text-status-danger">picture_as_pdf</span>
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate font-label-md text-label-md font-semibold text-on-surface">{archivo?.name}</span>
                      <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                        {analisis.paginas} pág. · {analisis.caracteresDeTexto.toLocaleString('es-MX')} caracteres de texto
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVerPdf((v) => !v)}
                    aria-expanded={verPdf}
                    className="flex shrink-0 items-center gap-1 rounded bg-surface-container-low px-space-sm py-1 font-label-sm text-label-sm text-primary transition-colors hover:bg-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{verPdf ? 'visibility_off' : 'visibility'}</span>
                    {verPdf ? 'Ocultar PDF' : 'Ver PDF'}
                  </button>
                </div>

                {analisis.escaneo?.baja && (
                  <div role="alert" className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-danger bg-surface-container-low p-space-sm font-body-sm text-body-sm text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[20px] text-status-danger">blur_on</span>
                    <div className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md font-semibold">Escaneo con baja resolución (unos {analisis.escaneo.ppp} dpi)</span>
                      <span>
                        Por eso puede haber campos vacíos o mal leídos. Escanee de nuevo el documento a {analisis.escaneo.recomendado} dpi y
                        súbalo sin comprimir, o complete la ficha a mano comparándola con el PDF.
                      </span>
                    </div>
                  </div>
                )}

                {leidoPorOcr && (
                  <div role="status" className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-warning bg-surface-container-low p-space-sm font-body-sm text-body-sm text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[20px] text-status-warning">document_scanner</span>
                    <div className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md font-semibold">Escaneo leído con OCR</span>
                      <span>
                        Se leyeron {analisis.ocr.camposLeidos} datos del formato del DIFEM (confianza media {analisis.ocr.confianzaMedia} %).{' '}
                        {porConfirmarOcr.length
                          ? porConfirmarOcr.length === 1
                            ? '1 campo resaltado requiere confirmación: compárelo con el documento.'
                            : `${porConfirmarOcr.length} campos resaltados requieren confirmación: compárelos con el documento.`
                          : 'Coteje la ficha con el documento antes de guardar.'}
                      </span>
                      {pendientesCriticos.length > 0 && (
                        <span className="font-semibold text-status-danger">
                          No se podrá guardar hasta confirmar o corregir: {pendientesCriticos.map((k) => ETIQUETA_CAMPO[k] || k).join(', ')}.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {capturaManual && (
                  <div role="status" className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-info bg-surface-container-low p-space-sm font-body-sm text-body-sm text-on-surface">
                    <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[20px] text-status-info">document_scanner</span>
                    <div className="flex flex-col gap-1">
                      <span className="font-label-md text-label-md font-semibold">Este PDF es un escaneo sin texto</span>
                      <span>
                        El reconocimiento de texto no identificó el formato. Consulte el documento en el visor y transcriba en la ficha
                        los datos del alumno, su CURP, peso, talla y los datos del tutor. Al guardar se validan igual que un PDF digital.
                      </span>
                    </div>
                  </div>
                )}

                {/* Categoría única del padrón: se informa qué partes del expediente se reconocieron. */}
                <div className="flex flex-col gap-1 rounded-lg bg-surface-container-low p-space-sm" role="status">
                  <span className="flex items-center gap-1 font-label-sm text-label-sm font-bold uppercase tracking-wider text-on-surface-variant">
                    <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-status-success">folder_special</span>
                    Se archivará como
                  </span>
                  <span className="font-label-md text-label-md font-semibold text-primary-container">
                    {tipoDef?.etiquetaNumerada || '1. Expediente Integral de Registro'}
                  </span>
                  {analisis.clasificacion?.componentes?.length ? (
                    <div className="flex flex-col gap-0.5 font-body-sm text-[12px] text-on-surface-variant">
                      <span>Partes reconocidas en el PDF (se guarda completo, en un solo archivo):</span>
                      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pl-space-sm">
                        {analisis.clasificacion.componentes.map((d) => (
                          <li key={d.clave} className="flex items-center gap-1">
                            <span aria-hidden="true" className="material-symbols-outlined text-[14px] text-status-success">check_small</span>
                            <span className="font-semibold text-on-surface">{d.etiqueta}</span>
                            {d.paginas && <span>· pág. {d.paginas.join(', ')}</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <span className="font-body-sm text-[12px] text-on-surface-variant">
                      {analisis.clasificacion?.motivo || 'No se reconocieron las partes del expediente; revise la ficha con el visor.'}
                    </span>
                  )}
                </div>

                {!capturaManual && (
                <>
                <div className="flex items-center justify-between">
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">Checklist de verificación</h2>
                  <span className="font-data-mono-sm text-data-mono-sm font-semibold text-primary-container">
                    {checklistTipo.filter((c) => c.encontrado).length} / {checklistTipo.length} encontrados
                  </span>
                </div>
                <ul className="flex flex-col gap-space-xs" aria-label={`Criterios de ${tipoDef?.etiqueta || 'verificación'}`}>
                  {checklistTipo.map((c) => {
                    const est = ESTADO_CHECK[c.estado] || ESTADO_CHECK.no_encontrado;
                    const fallas = c.validaciones.filter((v) => !v.ok);
                    const campo = CAMPO_DEL_CHECK[c.campo];
                    const corregido = campo && editados.includes(campo);
                    return (
                      <li key={c.campo} className={`flex items-start gap-space-sm rounded-lg p-space-sm ${est.fondo}`}>
                        <span aria-hidden="true" className={`material-symbols-outlined shrink-0 text-[20px] ${est.color}`}>{est.icono}</span>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-label-md text-label-md text-on-surface">{c.etiqueta}</span>
                            <span className={`shrink-0 font-label-sm text-label-sm font-semibold ${est.color}`}>
                              {corregido ? 'Corregido' : est.texto}
                            </span>
                          </div>
                          <span className="truncate font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                            {c.valor ?? '—'}
                            {c.ocr && <span className="font-body-sm text-[11px]"> · OCR {c.ocr.confianza} %</span>}
                          </span>
                          {fallas.map((f) => (
                            <span key={f.regla} className="font-body-sm text-[12px] text-status-warning">✗ {f.regla}</span>
                          ))}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                </>
                )}
                {analisis.advertencias.filter((a) => !analisis.requiereOcr || !/escane/i.test(a)).map((a) => (
                  <p key={a} className="font-body-sm text-body-sm text-status-warning">{a}</p>
                ))}
              </div>

            </aside>

            {/* Ficha editable */}
            <section className="flex min-w-0 flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm lg:col-span-5">
              <div className="flex flex-wrap items-center justify-between gap-space-sm">
                <h2 className="font-headline-sm text-headline-sm text-on-surface">Ficha del beneficiario</h2>
                <span className="font-body-sm text-body-sm text-on-surface-variant">
                  Revise cada dato; lo marcado como <span className="font-semibold text-secondary">editado</span> se corrigió respecto al PDF.
                </span>
              </div>

              <datalist id="lista-cct">
                {escuelas.map((e) => (
                  <option key={e.cct} value={e.cct}>{e.nombre}</option>
                ))}
              </datalist>

              {SECCIONES.filter((sec) => SECCIONES_FICHA.includes(sec.id)).map((sec) => (
                <fieldset key={sec.titulo} disabled={fase === 'guardando'} onFocus={sincronizarVisor} className="flex flex-col gap-space-sm">
                  <legend className="mb-space-xs flex items-center gap-1 font-label-sm text-label-sm font-bold uppercase tracking-wider text-primary-container">
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px]">{sec.icono}</span>
                    {sec.titulo}
                  </legend>
                  <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2">
                    {sec.campos.map((c) => (
                      <div key={c.key} className={c.ancho ? 'sm:col-span-2 lg:col-span-1 2xl:col-span-2' : ''}>
                      <Campo
                        key={c.key}
                        def={c}
                        valor={ficha[c.key]}
                        onChange={(v) => setCampo(c.key, v, c.upper)}
                        error={errores[c.key]}
                        aviso={avisos[c.key]}
                        editado={editados.includes(c.key)}
                        extraido={extraida[c.key]}
                        ocr={porConfirmarOcr.includes(c.key) ? analisis.ocr.campos[c.key] : null}
                        onConfirmarOcr={() => setConfirmadosOcr((l) => [...l, c.key])}
                        ayuda={
                          c.key === 'talla' && ficha.talla !== '' && !Number.isNaN(Number(ficha.talla))
                            ? `= ${(Number(ficha.talla) / 100).toFixed(2)} m en el diccionario de datos`
                            : c.key === 'escuela_cct' && escuelaSeleccionada
                              ? `${escuelaSeleccionada.nombre}${escuelaSeleccionada.turno ? ` · turno ${escuelaSeleccionada.turno.toLowerCase()}` : ''}${
                                  cctDocumento && ficha.escuela_cct === cctDocumento ? ' · tomado del documento oficial' : ''
                                }`
                              : null
                        }
                      />
                      </div>
                    ))}
                  </div>
                </fieldset>
              ))}

              <div className="flex flex-col-reverse items-stretch justify-between gap-space-sm border-t border-border-subtle pt-space-md sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={reiniciar}
                  disabled={fase === 'guardando'}
                  className="flex h-11 items-center justify-center gap-1 rounded bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container disabled:opacity-50"
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[18px]">restart_alt</span>
                  Usar otro PDF
                </button>
                <div className="flex flex-col items-stretch gap-1 sm:items-end">
                  {pendientesCriticos.length > 0 && (
                    <span role="alert" className="font-body-sm text-[12px] font-semibold text-status-danger">
                      Confirme o corrija {pendientesCriticos.length === 1 ? 'el campo crítico' : `los ${pendientesCriticos.length} campos críticos`} leído(s) con baja confianza.
                    </span>
                  )}
                  {porConfirmarOcr.length > 0 && (
                    <span className="font-body-sm text-[12px] font-medium text-status-warning">
                      {porConfirmarOcr.length === 1 ? 'Queda 1 campo leído' : `Quedan ${porConfirmarOcr.length} campos leídos`} por OCR sin confirmar.
                    </span>
                  )}
                  {faltanRequeridos ? (
                    <span className="font-body-sm text-[12px] text-on-surface-variant">Falta: {faltantes.join(', ')}.</span>
                  ) : (
                    catalogo?.cicloActual && (
                      <span className="font-body-sm text-[12px] text-on-surface-variant">
                        Se guardará en el expediente del ciclo escolar {destinoHistorico ? `histórico ${cicloDestino}` : `vigente ${cicloDestino}`}.
                      </span>
                    )
                  )}
                  <button
                    type="button"
                    onClick={confirmar}
                    disabled={faltanRequeridos || pendientesCriticos.length > 0 || fase === 'guardando'}
                    aria-busy={fase === 'guardando'}
                    className="flex h-11 items-center justify-center gap-2 rounded bg-primary-container px-space-lg font-label-md text-label-md text-on-primary shadow-sm transition-[background-color,box-shadow] duration-200 hover:bg-deep-wine-dark hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${fase === 'guardando' ? 'motion-safe:animate-spin' : ''}`}>
                      {fase === 'guardando' ? 'progress_activity' : 'task_alt'}
                    </span>
                    {fase === 'guardando' ? 'Guardando…' : 'Confirmar y guardar en el padrón'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Paso 3: resultado */}
        {fase === 'listo' && resultado && (
          <Resultado
            resultado={resultado}
            onOtro={reiniciar}
            pendientes={cola.length}
            onSiguiente={siguienteDeLaCola}
            biblioteca={
              cctBiblioteca
                ? `/escuelas?cct=${encodeURIComponent(cctBiblioteca)}${origen.ciclo ? `&ciclo=${encodeURIComponent(origen.ciclo)}` : ''}#repositorio`
                : null
            }
          />
        )}
      </div>
    </AppLayout>
  );
}

function Pasos({ fase }) {
  const pasos = [
    { id: 'subir', label: 'Subir PDF', activo: ['inicio', 'analizando'] },
    { id: 'revisar', label: 'Revisar', activo: ['revision', 'guardando'] },
    { id: 'guardar', label: 'Guardado', activo: ['listo'] },
  ];
  const actual = pasos.findIndex((p) => p.activo.includes(fase));
  return (
    <ol className="flex min-w-0 flex-wrap items-center gap-space-xs md:shrink-0" aria-label="Progreso del registro">
      {pasos.map((p, i) => {
        const hecho = i < actual || fase === 'listo';
        const esActual = i === actual && fase !== 'listo';
        return (
          <li key={p.id} className="flex items-center gap-space-xs" aria-current={esActual ? 'step' : undefined}>
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full font-label-sm text-label-sm font-bold ${
                hecho ? 'bg-status-success text-pure-white' : esActual ? 'bg-primary-container text-on-primary' : 'bg-surface-container text-on-surface-variant'
              }`}
            >
              {hecho ? <span aria-hidden="true" className="material-symbols-outlined text-[16px]">check</span> : i + 1}
            </span>
            <span className={`font-label-sm text-label-sm ${esActual ? 'font-semibold text-on-surface' : 'text-on-surface-variant'}`}>{p.label}</span>
            {i < pasos.length - 1 && <span aria-hidden="true" className="mx-1 h-px w-3 bg-border-strong sm:w-6" />}
          </li>
        );
      })}
    </ol>
  );
}

// Por qué un valor leído por OCR se debe confirmar (motivo calculado en el servidor).
function mensajeOcr(key, ocr) {
  if (ocr.verificado === false && /curp/.test(key)) return 'Leído por OCR: el dígito verificador no coincide. Compárelo con el documento.';
  if (ocr.motivo === 'incompleto') {
    const faltan = ocr.partes
      ? [!ocr.partes.paterno && 'primer apellido', !ocr.partes.materno && 'segundo apellido', !ocr.partes.nombre && 'nombre(s)'].filter(Boolean)
      : [];
    return `Leído por OCR de forma incompleta${faltan.length ? ` (falta ${faltan.join(' y ')})` : ''}. Complételo con el documento.`;
  }
  if (ocr.motivo === 'complementado') return 'Una parte del nombre se completó con las iniciales de la CURP. Confírmelo con el documento.';
  if (ocr.motivo === 'iniciales') return 'El nombre leído no coincide con las iniciales de su CURP. Compárelo con el documento.';
  if (ocr.motivo === 'ilegible') return `El OCR leyó «${ocr.leido}», que no es un municipio del Estado de México. Captúrelo con el documento.`;
  if (ocr.motivo === 'inferido') {
    const origen = { tutor: 'del domicilio del tutor', escuela: 'de la ubicación de la escuela', inegi: 'de la clave INEGI de la escuela' }[ocr.fuente];
    return `La casilla del alumno no se pudo leer; se tomó ${origen || 'de otra casilla del formato'}. Confírmelo con el documento.`;
  }
  return `Leído por OCR (${ocr.confianza} % de confianza). Compárelo con el documento.`;
}

// `ocr`: el valor lo leyó el OCR sin precisión suficiente; se resalta hasta que el
// operador lo corrija o pulse "Es correcto".
function Campo({ def, valor, onChange, error, aviso, editado, extraido, ayuda, ocr, onConfirmarOcr }) {
  const id = `campo-${def.key}`;
  const mensaje = error || aviso;
  const base = `h-[42px] w-full rounded border border-solid px-space-sm font-body-md text-body-md text-on-surface outline-none transition-[border-color,box-shadow] duration-200 focus:ring-4 ${
    error ? 'border-status-danger focus:ring-error-container' : aviso || ocr ? 'border-status-warning focus:ring-tertiary-fixed' : 'border-border-subtle focus:border-primary-container focus:ring-primary-fixed/70'
  } ${ocr && !mensaje ? 'border-2 focus:!border-status-warning' : ''} ${def.mono ? 'font-data-mono-md text-data-mono-md tracking-wider' : ''} ${
    editado ? 'bg-secondary-fixed/30' : ocr ? 'bg-tertiary-fixed/30' : 'bg-surface-container-lowest'
  }`;
  const describedBy = mensaje ? `${id}-msg` : ocr ? `${id}-ocr` : ayuda ? `${id}-ayuda` : undefined;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex items-center justify-between gap-2 font-label-sm text-label-sm uppercase text-on-surface-variant">
        <span>
          {def.label} {def.required && <span className="font-bold text-status-danger">*</span>}
        </span>
        {editado && (
          <span className="normal-case text-secondary" title={`Valor extraído del PDF: ${extraido}`}>
            editado
          </span>
        )}
        {ocr && !editado && (
          <span className="flex items-center gap-0.5 normal-case font-semibold text-status-warning">
            <span aria-hidden="true" className="material-symbols-outlined text-[14px]">document_scanner</span>
            por confirmar
          </span>
        )}
      </label>
      {def.type === 'select' ? (
        <select id={id} value={valor} onChange={(e) => onChange(e.target.value)} className={base} aria-invalid={Boolean(mensaje)} aria-describedby={describedBy}>
          <option value="">Seleccionar…</option>
          {def.opciones.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={def.type || 'text'}
          step={def.step}
          inputMode={def.inputMode}
          maxLength={def.maxLength}
          list={def.lista}
          value={valor}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(mensaje)}
          aria-describedby={describedBy}
          className={`${base} ${def.upper ? 'uppercase' : ''}`}
        />
      )}
      {mensaje ? (
        <span id={`${id}-msg`} className={`font-body-sm text-[12px] font-medium ${error ? 'text-status-danger' : 'text-status-warning'}`}>
          {mensaje}
        </span>
      ) : ocr ? (
        <span id={`${id}-ocr`} className="flex flex-wrap items-center gap-x-2 font-body-sm text-[12px] font-medium text-status-warning">
          {mensajeOcr(def.key, ocr)}
          <button
            type="button"
            onClick={onConfirmarOcr}
            className="rounded px-1 font-semibold text-primary underline underline-offset-2 hover:text-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
          >
            Es correcto
          </button>
        </span>
      ) : (
        ayuda && (
          <span id={`${id}-ayuda`} className="truncate font-body-sm text-[12px] text-on-surface-variant">
            {ayuda}
          </span>
        )
      )}
    </div>
  );
}

function Resultado({ resultado, onOtro, pendientes = 0, onSiguiente, biblioteca }) {
  const b = resultado.beneficiario;
  const nombre = [b.nombre, b.apellido_paterno, b.apellido_materno].filter(Boolean).join(' ');
  return (
    <div role="status" className="flex flex-col gap-space-md rounded bg-pure-white p-space-lg shadow-sm motion-safe:animate-fade-up">
      <div className="flex items-center gap-space-sm text-status-success">
        <span aria-hidden="true" className="material-symbols-outlined text-[32px]">task_alt</span>
        <div className="flex flex-col">
          <h2 className="font-headline-sm text-headline-sm">
            Beneficiario {resultado.accion === 'creado' ? 'registrado' : 'actualizado'} en el padrón
          </h2>
          <span className="font-body-sm text-body-sm text-on-surface-variant">
            {nombre} · CURP <span className="font-data-mono-sm">{b.curp}</span>
          </span>
          <span className="font-body-sm text-body-sm text-on-surface">
            Documento: <strong>{resultado.tipo?.etiqueta}</strong> · ciclo {resultado.documento?.ciclo_escolar}
            {resultado.camposActualizados?.length ? ` · campos guardados: ${resultado.camposActualizados.join(', ')}` : ''}
          </span>
          {resultado.componentes?.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 font-body-sm text-body-sm text-on-surface">
              {resultado.componentes.map((d) => (
                <li key={d.clave} className="flex items-center gap-1">
                  <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-status-success">check_circle</span>
                  {d.etiqueta}
                  {d.paginas && <span className="text-on-surface-variant">· pág. {d.paginas.join(', ')}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-3">
        <Dato etiqueta="Escuela" valor={b.escuela_nombre ? `${b.escuela_nombre} (${b.escuela_cct})` : b.escuela_cct || '—'} />
        <Dato etiqueta="Peso / talla" valor={`${b.peso ?? '—'} kg · ${b.talla ?? '—'} cm`} />
        <Dato
          etiqueta={resultado.documento.duplicado ? `PDF ya archivado (#${resultado.documento.id}) por` : 'PDF anexado por'}
          valor={`${resultado.documento.subido_por?.nombre || '—'} · SHA-256 ${resultado.documento.sha256.slice(0, 12)}…`}
        />
      </div>

      {resultado.correcciones.length > 0 && (
        <div className="rounded bg-surface-container-low p-space-sm">
          <span className="font-label-sm text-label-sm font-bold uppercase text-on-surface-variant">
            Correcciones del operador respecto al PDF ({resultado.correcciones.length})
          </span>
          <ul className="mt-1 flex flex-col gap-0.5">
            {resultado.correcciones.map((c) => (
              <li key={c.campo} className="font-data-mono-sm text-data-mono-sm text-on-surface">
                {c.campo}: {String(c.extraido)} → {String(c.final)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {resultado.vinculacion && (
        <div
          className={`flex items-start gap-2 rounded border-0 border-l-4 border-solid px-space-md py-space-sm font-body-sm text-body-sm text-on-surface ${
            resultado.vinculacion.nuevoIngreso ? 'border-secondary bg-secondary-fixed/30' : 'border-status-success bg-status-success/10'
          }`}
        >
          <span aria-hidden="true" className={`material-symbols-outlined shrink-0 text-[18px] ${resultado.vinculacion.nuevoIngreso ? 'text-secondary' : 'text-status-success'}`}>
            {resultado.vinculacion.nuevoIngreso ? 'person_add' : 'link'}
          </span>
          <span className="flex flex-col gap-0.5">
            <strong>{resultado.vinculacion.descripcion}</strong>
            {resultado.vinculacion.escuela && (
              <span>
                Plantel: {resultado.vinculacion.escuela.nombre} ({resultado.vinculacion.escuela.cct})
                {resultado.vinculacion.escuela.turno ? ` · turno ${resultado.vinculacion.escuela.turno.toLowerCase()}` : ''}
                {resultado.vinculacion.escuela.nivel ? ` · ${resultado.vinculacion.escuela.nivel.toLowerCase()}` : ''}
              </span>
            )}
            <span className="text-on-surface-variant">
              {resultado.vinculacion.activo
                ? 'Ya aparece en el buscador de Beneficiarios y en el desglose de alumnos de su plantel.'
                : 'Está dado de baja: no aparece en el desglose del plantel ni en el buscador de alumnos activos.'}
            </span>
          </span>
        </div>
      )}
      {resultado.enrutamiento?.reenrutado && (
        <div className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-primary-container bg-primary-fixed/30 px-space-md py-space-sm font-body-sm text-body-sm text-on-surface">
          <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-[18px] text-primary-container">alt_route</span>
          <span>
            Expediente guardado en el plantel <strong>{resultado.enrutamiento.cctDestino}</strong>
            {resultado.enrutamiento.escuelaDestino && ` (${resultado.enrutamiento.escuelaDestino})`}, indicado en el documento oficial, en lugar del{' '}
            <strong>{resultado.enrutamiento.cctVista}</strong> abierto en la vista.
          </span>
        </div>
      )}
      {resultado.advertencias.filter((a) => !(resultado.enrutamiento?.reenrutado && /no al .* abierto en la vista/.test(a))).map((a) => (
        <p key={a} className="font-body-sm text-body-sm text-status-warning">{a}</p>
      ))}

      <div className="flex flex-wrap gap-space-sm">
        <Link
          to={`/beneficiarios/${b.id}#expediente-digital`}
          className="flex h-11 items-center gap-1.5 rounded bg-primary-container px-space-md font-label-md text-label-md text-pure-white no-underline shadow-sm transition-colors hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[18px]">folder_shared</span>
          Ver expediente
        </Link>
        {pendientes > 0 ? (
          <button
            type="button"
            onClick={onSiguiente}
            className="flex h-11 items-center gap-1.5 rounded bg-secondary px-space-md font-label-md text-label-md text-pure-white shadow-sm transition-colors hover:bg-on-secondary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">skip_next</span>
            Siguiente PDF ({pendientes} en cola)
          </button>
        ) : (
          <button
            type="button"
            onClick={onOtro}
            className="flex h-11 items-center gap-1.5 rounded bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">document_scanner</span>
            Registrar otro PDF
          </button>
        )}
        {biblioteca && (
          <Link
            to={biblioteca}
            className="flex h-11 items-center gap-1.5 rounded bg-surface-container px-space-md font-label-md text-label-md text-on-surface no-underline transition-colors hover:bg-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">folder_special</span>
            {resultado.enrutamiento?.reenrutado ? `Ir a la Biblioteca de ${resultado.enrutamiento.cctDestino}` : 'Volver a la Biblioteca'}
          </Link>
        )}
      </div>
    </div>
  );
}

function Dato({ etiqueta, valor }) {
  return (
    <div className="flex flex-col rounded bg-surface-container-low p-space-sm">
      <span className="font-label-sm text-[11px] font-semibold uppercase text-on-surface-variant">{etiqueta}</span>
      <span className="font-label-md text-label-md text-on-surface">{valor}</span>
    </div>
  );
}
