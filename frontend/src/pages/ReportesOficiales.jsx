import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppLayout from '../components/AppLayout.jsx';
import client from '../api/client.js';
import { formatoTamano } from '../components/VisorDocumento.jsx';

// Generación de Reportes Oficiales. Todo sale de la API (/api/reportes): el
// catálogo con sus indicadores vivos, la vista previa, la emisión del archivo PDF
// o XLSX (lo arma el backend con los datos del padrón en MySQL) y el histórico
// guardado en `reportes_emitidos` con el SHA-256 real de cada archivo.

const PAGE_SIZE = 8;

const FORMATOS = {
  pdf: { etiqueta: 'PDF', icono: 'picture_as_pdf', badge: 'bg-primary/10 text-primary', boton: 'bg-primary-container hover:bg-deep-wine-dark' },
  xlsx: { etiqueta: 'Excel', icono: 'table_chart', badge: 'bg-warm-sand/25 text-tertiary-container', boton: 'bg-warm-sand hover:bg-gold-hover' },
};

const ROLES = { admin: 'Administrador', operador: 'Operador', consultor: 'Consultor' };

function fechaHora(valor) {
  return new Date(valor).toLocaleString('es-MX', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function textoCelda(valor, tipo) {
  if (valor === '' || valor === null || valor === undefined) return '';
  if (tipo === 'numero') return Number(valor).toLocaleString('es-MX');
  if (tipo === 'porcentaje') return `${(Number(valor) * 100).toFixed(1)}%`;
  return String(valor);
}

function selloCorto(sha) {
  return sha ? `${sha.slice(0, 6)}...${sha.slice(-4)}` : '—';
}

// Con responseType 'blob' el cuerpo de un error también llega como Blob.
async function mensajeDeError(err, porDefecto) {
  const data = err.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text()).error || porDefecto;
    } catch {
      return porDefecto;
    }
  }
  return data?.error || porDefecto;
}

function guardarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function Metrica({ etiqueta, valor, detalle, icono, color = 'text-primary', detalleColor = 'text-on-surface-variant' }) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-pure-white p-space-md shadow-sm">
      <div className="flex flex-col">
        <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">{etiqueta}</span>
        <span className={`mt-1 font-headline-md text-headline-md font-bold ${color}`}>{valor}</span>
        <span className={`mt-0.5 font-data-mono-sm text-data-mono-sm ${detalleColor}`}>{detalle}</span>
      </div>
      <div className={`flex h-12 w-12 items-center justify-center rounded-full bg-surface-container-low ${color}`}>
        <span className="material-symbols-outlined text-[24px]">{icono}</span>
      </div>
    </div>
  );
}

// "AAAA-MM-DD" → "DD/MM/AAAA".
const fechaCorta = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

// Igual que MySQL: sin distinguir mayúsculas ni acentos.
const comparador = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const mismo = (a, b) => comparador.compare(a || '', b || '') === 0;
const coincide = (escuela, { nivel, localidad }) => (!nivel || mismo(escuela.nivel, nivel)) && (!localidad || mismo(escuela.localidad, localidad));

// Valores distintos y ordenados de un campo de las escuelas.
function valoresDe(escuelas, campo) {
  const ordenados = escuelas.map((e) => e[campo]).filter((v) => v && v.trim()).sort(comparador.compare);
  return ordenados.filter((v, i) => i === 0 || !mismo(v, ordenados[i - 1]));
}

// Filtros de un reporte (solo los que admite, `reporte.filtros`). Vacío = todo el municipio.
// Elegir nivel o localidad acorta la lista de escuelas y suelta lo que ya no coincide.
function FiltrosReporte({ reporte, escuelas, valor, onChange }) {
  const { nivel = '', localidad = '', cct = '' } = valor;
  const activos = [nivel, localidad, cct].filter(Boolean).length;
  const delNivel = useMemo(() => escuelas.filter((e) => coincide(e, { nivel })), [escuelas, nivel]);
  const visibles = useMemo(() => delNivel.filter((e) => coincide(e, { localidad })), [delNivel, localidad]);
  const opciones = {
    nivel: valoresDe(escuelas, 'nivel').map((v) => [v, v]),
    localidad: valoresDe(delNivel, 'localidad').map((v) => [v, v]),
    cct: visibles.map((e) => [e.cct, `${e.nombre} · ${e.cct}`]),
  };
  const campos = [
    ['nivel', 'Nivel', 'Todos los niveles'],
    ['localidad', 'Localidad', 'Todas las localidades'],
    ['cct', 'Escuela', 'Todas las escuelas'],
  ].filter(([campo]) => reporte.filtros?.includes(campo));

  function cambiar(campo, v) {
    const nuevo = { ...valor, [campo]: v };
    if (nuevo.localidad && !escuelas.some((e) => coincide(e, nuevo))) nuevo.localidad = '';
    if (nuevo.cct && !escuelas.some((e) => e.cct === nuevo.cct && coincide(e, nuevo))) nuevo.cct = '';
    onChange(nuevo);
  }

  if (!campos.length) return null;
  return (
    <details className="mt-space-sm rounded-lg bg-surface-container-low">
      <summary className="flex cursor-pointer items-center gap-space-xs rounded-lg px-space-sm py-space-sm font-label-md text-label-md text-primary hover:bg-surface-container">
        <span className="material-symbols-outlined text-[18px]">filter_alt</span>
        <span className="flex-1">Filtrar este reporte</span>
        <span className={`rounded px-space-xs py-0.5 font-label-sm text-label-sm ${activos ? 'bg-primary/10 font-semibold text-primary' : 'text-on-surface-variant'}`}>
          {activos ? `Parcial: ${activos} filtro${activos === 1 ? '' : 's'}` : 'Todo el municipio'}
        </span>
      </summary>
      <div className="flex flex-col gap-space-sm p-space-sm">
        {campos.map(([campo, etiqueta, todos]) => (
          <label key={campo} className="flex flex-col gap-1 font-label-sm text-label-sm text-on-surface-variant">
            {etiqueta}
            <select
              value={valor[campo] || ''}
              onChange={(e) => cambiar(campo, e.target.value)}
              className="w-full cursor-pointer rounded bg-pure-white px-space-sm py-1.5 font-body-md text-body-md text-on-surface shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <option value="">{todos}</option>
              {opciones[campo].map(([v, texto]) => (
                <option key={v} value={v}>
                  {texto}
                </option>
              ))}
            </select>
          </label>
        ))}
        {activos > 0 && (
          <button
            type="button"
            onClick={() => onChange({})}
            className="self-start rounded px-space-xs py-1 font-label-md text-label-md text-primary hover:bg-surface-container"
          >
            Quitar filtros
          </button>
        )}
      </div>
    </details>
  );
}

// Solo los filtros con valor, como los espera la API.
const filtrosActivos = (valor) => Object.fromEntries(Object.entries(valor || {}).filter(([, v]) => v));

function VistaPrevia({ tipo, ciclo, periodo, filtros, onClose }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const cerrarRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let activo = true;
    client
      .get(`/reportes/${tipo}/datos`, { params: { ciclo: ciclo || undefined, ...periodo, ...filtrosActivos(filtros) } })
      .then((res) => activo && setDatos(res.data))
      .catch((err) => activo && setError(err.response?.data?.error || 'No se pudo cargar la vista previa.'));
    return () => {
      activo = false;
    };
  }, [tipo, ciclo, periodo, filtros]);

  useEffect(() => {
    const anterior = document.activeElement;
    cerrarRef.current?.focus();
    const onKeyDown = (e) => e.key === 'Escape' && onCloseRef.current();
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      anterior?.focus?.();
    };
  }, []);

  const alineacion = (c) => (c.tipo === 'texto' ? 'text-left' : 'text-right');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/70 p-space-md backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vista-previa-titulo"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-pure-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-space-md bg-surface-container-low p-space-md">
          <div>
            <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
              {datos ? `${datos.ref} · Ciclo ${datos.ciclo} · Corte en tiempo real` : 'Vista previa'}
            </span>
            <h3 id="vista-previa-titulo" className="font-headline-sm text-headline-sm text-primary">
              {datos?.titulo || 'Cargando…'}
            </h3>
            {datos?.filtro && <p className="font-body-sm text-body-sm font-semibold text-primary">{datos.filtro}</p>}
          </div>
          <button
            ref={cerrarRef}
            type="button"
            aria-label="Cerrar vista previa"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-container text-on-surface-variant hover:bg-surface-container-high"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="flex-1 overflow-auto">
          {error && <p className="p-space-lg font-body-md text-body-md text-status-danger">{error}</p>}
          {!error && !datos && (
            <p className="p-space-lg font-body-md text-body-md text-on-surface-variant">Consultando el padrón…</p>
          )}
          {datos && (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0">
                <tr className="bg-primary font-label-sm text-label-sm uppercase tracking-wider text-pure-white">
                  {datos.columnas.map((c) => (
                    <th key={c.titulo} className={`px-space-md py-space-sm font-semibold ${alineacion(c)}`}>
                      {c.titulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle font-body-sm text-body-sm text-on-surface">
                {datos.filas.map((fila, i) => (
                  <tr key={i} className="hover:bg-surface-container-low">
                    {datos.columnas.map((c, j) => (
                      <td key={c.titulo} className={`px-space-md py-1.5 ${alineacion(c)} ${c.tipo !== 'texto' ? 'font-data-mono-sm text-data-mono-sm' : ''}`}>
                        {textoCelda(fila[j], c.tipo)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0">
                <tr className="bg-surface-container-high font-body-sm text-body-sm font-bold text-on-surface">
                  {datos.columnas.map((c, j) => (
                    <td key={c.titulo} className={`px-space-md py-space-sm ${alineacion(c)}`}>
                      {textoCelda(datos.totales[j], c.tipo)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {datos?.notas?.length > 0 && (
          <ul className="flex flex-col gap-0.5 bg-surface-container-low px-space-md py-space-sm font-body-sm text-body-sm text-on-surface-variant">
            {datos.notas.map((nota) => (
              <li key={nota}>• {nota}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function ReportesOficiales() {
  const [catalogo, setCatalogo] = useState(null);
  const [errorCatalogo, setErrorCatalogo] = useState('');
  const [historial, setHistorial] = useState({ total: 0, filas: [] });
  const [pagina, setPagina] = useState(1);
  const [filtroTipo, setFiltroTipo] = useState('');
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const [generando, setGenerando] = useState(null); // `${tipo}:${formato}`
  const [ultimo, setUltimo] = useState(null);
  const [vistaPrevia, setVistaPrevia] = useState(null);
  // Ciclo escolar de consulta y emisión ('' = el vigente). Cambia el avance del
  // expediente en los reportes marcados "porCiclo"; la matrícula es siempre la vigente.
  const [ciclo, setCiclo] = useState('');
  // Periodo opcional (rango de fechas) dentro del ciclo: acota el expediente entregado
  // y la actividad de los reportes marcados "porPeriodo". Vacío = todo el ciclo.
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  // Filtros de cada reporte: { [tipo]: { nivel, localidad, cct } }.
  const [filtros, setFiltros] = useState({});
  const periodoInvalido = Boolean(fechaInicio && fechaFin && fechaInicio > fechaFin);
  const periodo = useMemo(
    () => (periodoInvalido ? {} : { fecha_inicio: fechaInicio || undefined, fecha_fin: fechaFin || undefined }),
    [fechaInicio, fechaFin, periodoInvalido]
  );
  const [toast, setToast] = useState({ visible: false, titulo: '', desc: '', error: false });
  const timerToast = useRef(null);

  const mostrarToast = useCallback((titulo, desc, error = false) => {
    window.clearTimeout(timerToast.current);
    setToast({ visible: true, titulo, desc, error });
    timerToast.current = window.setTimeout(() => setToast((t) => ({ ...t, visible: false })), error ? 7000 : 4500);
  }, []);
  useEffect(() => () => window.clearTimeout(timerToast.current), []);

  const cargarCatalogo = useCallback(() => {
    client
      .get('/reportes', { params: { ciclo: ciclo || undefined, ...periodo } })
      .then((res) => {
        setCatalogo(res.data);
        setErrorCatalogo('');
      })
      .catch((err) => setErrorCatalogo(err.response?.data?.error || 'No se pudo cargar el catálogo de reportes.'));
  }, [ciclo, periodo]);

  const cargarHistorial = useCallback(() => {
    setCargandoHistorial(true);
    client
      .get('/reportes/emitidos', { params: { page: pagina, pageSize: PAGE_SIZE, tipo: filtroTipo || undefined } })
      .then((res) => setHistorial(res.data))
      .catch((err) => mostrarToast('No se pudo cargar el histórico', err.response?.data?.error || 'Intente de nuevo.', true))
      .finally(() => setCargandoHistorial(false));
  }, [pagina, filtroTipo, mostrarToast]);

  useEffect(cargarCatalogo, [cargarCatalogo]);
  useEffect(cargarHistorial, [cargarHistorial]);

  async function descargar(emitido) {
    try {
      const res = await client.get(`/reportes/emitidos/${emitido.id}/archivo`, { responseType: 'blob' });
      guardarBlob(res.data, `${emitido.folio}.${emitido.formato}`);
      return true;
    } catch (err) {
      mostrarToast(`No se pudo descargar ${emitido.folio}`, await mensajeDeError(err, 'Intente de nuevo.'), true);
      return false;
    }
  }

  async function generar(reporte, formato) {
    setGenerando(`${reporte.tipo}:${formato}`);
    mostrarToast(`Generando ${FORMATOS[formato].etiqueta}: ${reporte.titulo}`, 'Consultando el padrón y calculando el sello SHA-256…');
    try {
      const { data: emitido } = await client.post(`/reportes/${reporte.tipo}`, {
        formato,
        ciclo: ciclo || undefined,
        ...(reporte.porPeriodo ? periodo : {}),
        ...filtrosActivos(filtros[reporte.tipo]),
      });
      setUltimo(emitido);
      if (await descargar(emitido)) {
        mostrarToast(`${emitido.folio} emitido`, `${FORMATOS[formato].etiqueta} de ${formatoTamano(emitido.tamano_bytes)} · descarga iniciada.`);
      }
      setPagina(1);
      setFiltroTipo('');
      cargarHistorial();
      cargarCatalogo();
    } catch (err) {
      mostrarToast('No se pudo generar el reporte', err.response?.data?.error || 'Intente de nuevo.', true);
    } finally {
      setGenerando(null);
    }
  }

  async function copiarSello(sha) {
    try {
      await navigator.clipboard.writeText(sha);
      mostrarToast('Sello copiado', `SHA-256: ${selloCorto(sha)}`);
    } catch {
      mostrarToast('No se pudo copiar', 'El navegador no permitió acceder al portapapeles.', true);
    }
  }

  const resumen = catalogo?.resumen;
  const esHistorico = Boolean(catalogo && catalogo.ciclo !== catalogo.cicloVigente);
  const totalPaginas = Math.max(1, Math.ceil(historial.total / PAGE_SIZE));
  const num = (v) => Number(v || 0).toLocaleString('es-MX');

  return (
    <AppLayout>
      <div className="flex w-full flex-col">
        {/* Encabezado institucional */}
        <div className="relative mb-space-lg overflow-hidden rounded-xl bg-pure-white p-space-lg shadow-sm">
          <div className="pointer-events-none absolute -bottom-10 -right-10 h-64 w-64 rounded-full bg-primary/5" />
          <div className="relative z-10 flex flex-col gap-space-md lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-col gap-space-xs">
              <div className="flex items-center gap-space-xs text-primary-container">
                <span className="material-symbols-outlined text-[18px]">verified</span>
                <span className="font-label-sm text-label-sm font-semibold uppercase tracking-widest text-primary">
                  Gobernanza y Transparencia DIF
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary">
                Generación de Reportes Oficiales
              </h1>
              <p className="max-w-3xl font-body-md text-body-md text-on-surface-variant">
                Reportes del padrón del DIF Municipal de San Felipe del Progreso, calculados con los datos vigentes al
                momento de emitirse. Cada archivo recibe un folio y un sello SHA-256 que se verifica en cada descarga.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-space-xs rounded-lg bg-surface-container-low px-space-md py-space-sm shadow-inner">
              <span className="material-symbols-outlined text-[20px] text-warm-sand">calendar_month</span>
              <div className="flex flex-col">
                <label htmlFor="ciclo-reporte" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                  Periodo / ciclo escolar
                </label>
                <select
                  id="ciclo-reporte"
                  value={ciclo}
                  onChange={(e) => setCiclo(e.target.value)}
                  className="cursor-pointer rounded bg-transparent font-label-md text-label-md font-bold text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {(catalogo?.ciclos || []).map((c, i) => (
                    <option key={c} value={i === 0 ? '' : c}>
                      {c}
                      {i === 0 ? ' (vigente)' : ' (histórico)'}
                    </option>
                  ))}
                </select>
              </div>
              <span className="mx-space-xs hidden h-8 w-px bg-border-subtle sm:block" />
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Periodo (opcional)</span>
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    type="date"
                    aria-label="Fecha de inicio del periodo"
                    value={fechaInicio}
                    onChange={(e) => setFechaInicio(e.target.value)}
                    className="rounded bg-pure-white px-1 font-label-md text-label-md text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                  <span className="text-on-surface-variant">a</span>
                  <input
                    type="date"
                    aria-label="Fecha de fin del periodo"
                    value={fechaFin}
                    onChange={(e) => setFechaFin(e.target.value)}
                    className="rounded bg-pure-white px-1 font-label-md text-label-md text-primary outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                  {(fechaInicio || fechaFin) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFechaInicio('');
                        setFechaFin('');
                      }}
                      title="Quitar el periodo (todo el ciclo)"
                      className="flex items-center rounded p-0.5 text-on-surface-variant hover:text-primary"
                    >
                      <span className="material-symbols-outlined text-[18px]">close</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
          {periodoInvalido && (
            <p role="alert" className="relative z-10 mt-space-md rounded-lg bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">
              La fecha de inicio debe ser anterior o igual a la fecha de fin.
            </p>
          )}
          {catalogo?.periodo && (
            <p role="status" className="relative z-10 mt-space-md flex items-start gap-space-xs rounded-lg bg-surface-container-low px-space-md py-space-sm font-body-sm text-body-sm text-on-surface">
              <span className="material-symbols-outlined text-[18px] text-primary">date_range</span>
              <span>
                Periodo del <strong>{fechaCorta(catalogo.periodo.inicio)}</strong> al <strong>{fechaCorta(catalogo.periodo.fin)}</strong>: en los
                reportes marcados con periodo, el expediente cuenta solo si se entregó en esas fechas y la actividad se calcula en
                ese rango. La matrícula sigue siendo el corte vigente. El periodo queda impreso en el archivo emitido.
              </span>
            </p>
          )}
          {esHistorico && (
            <p role="status" className="relative z-10 mt-space-md flex items-start gap-space-xs rounded-lg bg-warm-sand/15 px-space-md py-space-sm font-body-sm text-body-sm text-on-surface">
              <span className="material-symbols-outlined text-[18px] text-warm-sand">history</span>
              <span>
                Ciclo histórico <strong>{catalogo.ciclo}</strong>: el avance del expediente es el archivado en ese ciclo. La
                matrícula, el turno y el plantel son el corte vigente del padrón, porque el sistema no conserva la matrícula
                de ciclos anteriores. El ciclo queda impreso en el archivo emitido.
              </span>
            </p>
          )}
        </div>

        {/* Métricas reales */}
        <div className="mb-space-lg grid grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-4">
          <Metrica
            etiqueta="Reportes emitidos (mes)"
            valor={resumen ? num(resumen.emitidosMes) : '—'}
            detalle={resumen ? `${num(resumen.emitidosTotal)} en total` : ''}
            icono="description"
          />
          <Metrica
            etiqueta="Planteles con alumnos"
            valor={resumen ? `${num(resumen.plantelesConAlumnos)} / ${num(resumen.planteles)}` : '—'}
            detalle="Catálogo de escuelas del padrón"
            icono="account_balance"
            color="text-warm-sand"
          />
          <Metrica
            etiqueta="Alumnos activos"
            valor={resumen ? num(resumen.alumnosActivos) : '—'}
            detalle="Base de todos los reportes"
            icono="groups"
            color="text-primary-container"
          />
          <Metrica
            etiqueta="Integridad de archivos"
            valor="SHA-256"
            detalle="Verificado al descargar"
            icono="verified_user"
            color="text-status-success"
          />
        </div>

        {/* Último reporte emitido en esta sesión */}
        <div className="mb-space-lg rounded-xl bg-pure-white p-space-md shadow-sm">
          <div className="flex items-center gap-space-sm">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-container-low text-primary">
              <span className="material-symbols-outlined text-[22px]">visibility</span>
            </div>
            {ultimo ? (
              <div className="flex flex-1 flex-wrap items-center justify-between gap-space-sm">
                <div className="flex flex-col">
                  <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                    Último reporte emitido en esta sesión
                  </span>
                  <span className="font-label-md text-label-md font-bold text-primary">
                    {ultimo.folio} · {ultimo.titulo}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-space-md font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                  <span>{fechaHora(ultimo.creado_en)}</span>
                  <span className={`rounded px-2 py-0.5 font-label-sm text-label-sm font-semibold ${FORMATOS[ultimo.formato].badge}`}>
                    {FORMATOS[ultimo.formato].etiqueta} ({formatoTamano(ultimo.tamano_bytes)})
                  </span>
                  <span title={`SHA-256: ${ultimo.sha256}`}>SHA-256 {selloCorto(ultimo.sha256)}</span>
                </div>
              </div>
            ) : (
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Aún no se ha emitido ningún reporte en esta sesión. Elige un reporte del catálogo y su formato.
              </span>
            )}
          </div>
        </div>

        {/* Catálogo de reportes */}
        {errorCatalogo && (
          <div className="mb-space-lg rounded-xl bg-status-danger/10 p-space-md font-body-md text-body-md text-status-danger">
            {errorCatalogo}
          </div>
        )}
        <div className="mb-space-xl grid grid-cols-1 gap-space-lg md:grid-cols-2">
          {!catalogo && !errorCatalogo &&
            [0, 1, 2, 3, 4].map((i) => <div key={i} className="h-72 animate-pulse rounded-xl bg-pure-white shadow-sm" />)}
          {catalogo?.reportes.map((reporte) => (
            <div
              key={reporte.tipo}
              className="group relative flex flex-col justify-between overflow-hidden rounded-xl bg-pure-white shadow-sm transition-all hover:shadow-md"
            >
              <div className="absolute left-0 top-0 h-1 w-full bg-warm-sand" />
              <div className="flex flex-1 flex-col p-space-lg">
                <div className="mb-space-md flex items-start justify-between gap-space-sm">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-surface-container-low text-primary transition-transform group-hover:scale-105">
                    <span className="material-symbols-outlined text-[28px]">{reporte.icono}</span>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="rounded bg-surface-container-high px-space-xs py-0.5 font-data-mono-sm text-data-mono-sm text-on-surface">
                      REF: {reporte.ref}
                    </span>
                    <span
                      title={reporte.porCiclo ? 'El avance del expediente cambia con el ciclo elegido' : 'Corte vigente del padrón; no depende del ciclo'}
                      className="rounded bg-surface-container-low px-space-xs py-0.5 font-label-sm text-[11px] text-on-surface-variant"
                    >
                      {reporte.porCiclo ? `Expediente del ciclo ${catalogo.ciclo}` : 'Corte vigente'}
                    </span>
                    {reporte.porPeriodo && catalogo.periodo && (
                      <span className="rounded bg-primary/10 px-space-xs py-0.5 font-label-sm text-[11px] font-semibold text-primary">
                        {fechaCorta(catalogo.periodo.inicio)} – {fechaCorta(catalogo.periodo.fin)}
                      </span>
                    )}
                  </div>
                </div>
                <h2 className="mb-space-xs font-headline-sm text-headline-sm text-primary">{reporte.titulo}</h2>
                <p className="mb-space-md flex-1 font-body-md text-body-md leading-relaxed text-on-surface-variant">
                  {reporte.descripcion}
                </p>
                <div className="flex items-center justify-between gap-space-sm rounded-lg bg-surface-container-low p-space-sm">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">{reporte.indicador.etiqueta}</span>
                    <span className="font-data-mono-md text-data-mono-md font-bold text-primary">{reporte.indicador.valor}</span>
                    <span className="font-label-sm text-label-sm text-on-surface-variant">{reporte.indicador.detalle}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setVistaPrevia(reporte.tipo)}
                    className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-space-sm py-1.5 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container"
                  >
                    <span className="material-symbols-outlined text-[18px]">preview</span>
                    <span>Vista previa</span>
                  </button>
                </div>
                <FiltrosReporte
                  reporte={reporte}
                  escuelas={catalogo.escuelas || []}
                  valor={filtros[reporte.tipo] || {}}
                  onChange={(v) => setFiltros((f) => ({ ...f, [reporte.tipo]: v }))}
                />
              </div>
              <div className="flex items-center gap-space-sm bg-surface-container-low p-space-md">
                {Object.entries(FORMATOS).map(([formato, f]) => {
                  const ocupado = generando === `${reporte.tipo}:${formato}`;
                  return (
                    <button
                      key={formato}
                      type="button"
                      disabled={Boolean(generando)}
                      onClick={() => generar(reporte, formato)}
                      className={`flex flex-1 cursor-pointer items-center justify-center gap-space-xs rounded px-space-sm py-2 font-label-md text-label-md text-pure-white shadow-sm transition-colors disabled:cursor-wait disabled:opacity-60 ${f.boton}`}
                    >
                      <span className={`material-symbols-outlined text-[18px] ${ocupado ? 'animate-spin' : ''}`}>
                        {ocupado ? 'progress_activity' : f.icono}
                      </span>
                      <span>{ocupado ? 'Generando…' : `Generar ${f.etiqueta}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Histórico de reportes emitidos */}
        <div className="mb-space-lg overflow-hidden rounded-xl bg-pure-white shadow-sm">
          <div className="flex flex-col gap-space-md bg-surface-container-low p-space-lg sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-space-sm">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-container text-pure-white">
                <span className="material-symbols-outlined text-[22px]">history</span>
              </div>
              <div>
                <h3 className="font-headline-sm text-headline-sm text-primary">Histórico de Reportes Emitidos</h3>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Archivos guardados en el servidor con folio, autor y sello SHA-256.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-space-sm">
              <select
                aria-label="Filtrar por tipo de reporte"
                value={filtroTipo}
                onChange={(e) => {
                  setFiltroTipo(e.target.value);
                  setPagina(1);
                }}
                className="cursor-pointer rounded bg-pure-white px-space-sm py-1.5 font-label-md text-label-md text-on-surface shadow-sm outline-none"
              >
                <option value="">Todos los reportes</option>
                {catalogo?.reportes.map((r) => (
                  <option key={r.tipo} value={r.tipo}>
                    {r.ref} · {r.titulo}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={cargarHistorial}
                className="flex cursor-pointer items-center gap-space-xs rounded px-space-sm py-1.5 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container hover:text-deep-wine-dark"
              >
                <span className={`material-symbols-outlined text-[18px] ${cargandoHistorial ? 'animate-spin' : ''}`}>sync</span>
                <span>Actualizar</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="tabla-tarjetas w-full border-collapse text-left">
              <thead>
                <tr className="bg-surface-container-high font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                  <th className="py-space-md px-space-lg font-semibold">Folio / Documento</th>
                  <th className="py-space-md px-space-md font-semibold">Tipo</th>
                  <th className="py-space-md px-space-md font-semibold">Fecha y Hora</th>
                  <th className="py-space-md px-space-md font-semibold">Generado Por</th>
                  <th className="py-space-md px-space-md font-semibold">Sello SHA-256</th>
                  <th className="py-space-md px-space-lg text-right font-semibold">Descarga</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle font-body-sm text-body-sm text-on-surface">
                {historial.filas.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-space-lg py-space-lg text-center text-on-surface-variant">
                      {cargandoHistorial ? 'Cargando…' : 'Todavía no se ha emitido ningún reporte.'}
                    </td>
                  </tr>
                )}
                {historial.filas.map((row) => {
                  const f = FORMATOS[row.formato];
                  return (
                    <tr key={row.id} className="transition-colors hover:bg-surface-container-low">
                      <td data-label="Folio / Documento" className="py-space-md px-space-lg">
                        <div className="flex flex-col">
                          <span className="font-label-md text-label-md font-bold text-primary">{row.folio}</span>
                          <span className="text-on-surface-variant">
                            {row.titulo} · ciclo {row.ciclo_escolar}
                            {row.fecha_inicio ? ` · periodo ${fechaCorta(row.fecha_inicio)}–${fechaCorta(row.fecha_fin)}` : ''} · {num(row.filas)} filas
                          </span>
                          {row.filtros && <span className="font-semibold text-primary">{row.filtros}</span>}
                        </div>
                      </td>
                      <td data-label="Tipo" className="py-space-md px-space-md">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 font-label-sm text-label-sm font-semibold ${f.badge}`}>
                          <span className="material-symbols-outlined text-[14px]">{f.icono}</span>
                          {f.etiqueta} ({formatoTamano(row.tamano_bytes)})
                        </span>
                      </td>
                      <td data-label="Fecha y hora" className="whitespace-nowrap py-space-md px-space-md font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                        {fechaHora(row.creado_en)}
                      </td>
                      <td data-label="Generado por" className="py-space-md px-space-md">
                        <span className="font-medium text-on-surface">{row.autor || 'Usuario eliminado'}</span>
                        <span className="block font-label-sm text-label-sm text-on-surface-variant">
                          {ROLES[row.autor_rol] || row.autor_rol || ''}
                        </span>
                      </td>
                      <td data-label="Sello SHA-256" className="py-space-md px-space-md font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                        <button
                          type="button"
                          onClick={() => copiarSello(row.sha256)}
                          title={`SHA-256: ${row.sha256}\nClic para copiar`}
                          className="cursor-pointer hover:text-primary"
                        >
                          {selloCorto(row.sha256)}
                        </button>
                      </td>
                      <td data-label="Descarga" className="py-space-md px-space-lg text-right">
                        <button
                          type="button"
                          onClick={() => descargar(row)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded px-space-sm py-1.5 font-label-md text-label-md text-pure-white shadow-sm transition-colors ${f.boton}`}
                        >
                          <span className="material-symbols-outlined text-[16px]">download</span>
                          <span>Bajar</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col items-center justify-between gap-space-sm bg-surface-container-low px-space-lg py-space-sm sm:flex-row">
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              Mostrando {historial.filas.length} de {num(historial.total)} reportes emitidos
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Página anterior"
                disabled={pagina === 1}
                onClick={() => setPagina((p) => Math.max(1, p - 1))}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded bg-pure-white font-semibold text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_left</span>
              </button>
              <span className="px-space-sm font-label-sm text-label-sm font-bold text-on-surface">
                {pagina} / {totalPaginas}
              </span>
              <button
                type="button"
                aria-label="Página siguiente"
                disabled={pagina >= totalPaginas}
                onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded bg-pure-white font-semibold text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_right</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {vistaPrevia && <VistaPrevia tipo={vistaPrevia} ciclo={ciclo} filtros={filtros[vistaPrevia]} periodo={catalogo?.reportes?.find((r) => r.tipo === vistaPrevia)?.porPeriodo ? periodo : undefined} onClose={() => setVistaPrevia(null)} />}

      {/* Aviso flotante */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed bottom-6 right-6 z-50 flex max-w-md items-center gap-space-sm rounded-lg px-space-md py-space-sm text-pure-white shadow-xl transition-all duration-300 ${
          toast.error ? 'bg-status-danger' : 'bg-deep-wine-dark'
        } ${toast.visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-24 opacity-0'}`}
      >
        <span className="material-symbols-outlined text-[24px] text-warm-sand">{toast.error ? 'error' : 'task_alt'}</span>
        <div className="flex flex-col">
          <span className="font-label-md text-label-md font-semibold text-pure-white">{toast.titulo}</span>
          <span className="font-data-mono-sm text-data-mono-sm text-warm-sand">{toast.desc}</span>
        </div>
      </div>
    </AppLayout>
  );
}
