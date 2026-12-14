import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client.js';
import { SIN_RUTA } from '../utils/catalogos.js';
import { descargarExportacion } from '../utils/descargas.js';
import AppLayout from '../components/AppLayout.jsx';
import VisorDocumento, { formatoTamano } from '../components/VisorDocumento.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage, isAdmin } from '../utils/roles.js';

const PAGE_SIZE = 10;

const LEVEL_BADGE = {
  Primaria: 'bg-primary-container text-on-primary',
  Preescolar: 'bg-secondary text-on-secondary',
  Secundaria: 'bg-tertiary-container text-tertiary-fixed',
};

const LEVEL_PILL_COLOR = {
  all: 'text-on-surface',
  Primaria: 'text-primary-container',
  Preescolar: 'text-secondary',
  Secundaria: 'text-tertiary-container',
};

// Catálogos del formulario de alta y edición de planteles: los mismos valores que
// acepta el backend (OPCIONES en escuelasController.js) y que trae el padrón del DIFEM.
const NIVELES = ['Preescolar', 'Primaria', 'Secundaria'];
const TURNOS = ['Matutino', 'Vespertino', 'Tiempo Completo'];
const SOSTENIMIENTOS = ['Federal', 'Estatal', 'Conafe'];
const MARGINACIONES = ['Muy bajo', 'Bajo', 'Medio', 'Alto', 'Muy alto'];
// Formato SEP de la clave CCT (CCT_RE en escuelasController.js), p. ej. 15DPR1234X.
const CCT_RE = /^[0-9]{2}[A-Z]{3}[0-9]{4}[A-Z0-9]$/;

const MARGINACION_BADGE = {
  'Muy alto': 'bg-error-container text-on-error-container',
  Alto: 'bg-error-container/60 text-on-error-container',
  Medio: 'bg-tertiary-fixed text-on-tertiary-fixed',
  Bajo: 'bg-status-success/10 text-status-success',
  'Muy bajo': 'bg-status-success/10 text-status-success',
};

// Valores distintos de un campo, ordenados (para los filtros derivados de los datos reales).
function distintos(rows, campo) {
  return [...new Set(rows.map((r) => r[campo]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
}

// Apariencia de cada carpeta. Los NOMBRES, el orden y qué categorías existen
// vienen del catálogo único del backend (GET /api/documentos/catalogo). En la vista
// del CCT solo hay evidencias propias del plantel: los expedientes de los alumnos se
// consultan en su perfil o en el desglose "Alumnos del plantel".
const ESTILO_CATEGORIA = {
  recepcion: { icon: 'receipt_long', iconBg: 'bg-surface-container group-hover:bg-on-surface-variant', iconColor: 'text-on-surface-variant group-hover:text-pure-white' },
  acta_ceap: { icon: 'gavel', iconBg: 'bg-surface-container group-hover:bg-on-surface-variant', iconColor: 'text-on-surface-variant group-hover:text-pure-white' },
  evidencia_foto: { icon: 'photo_camera', iconBg: 'bg-surface-container group-hover:bg-on-surface-variant', iconColor: 'text-on-surface-variant group-hover:text-pure-white' },
};
const GRUPOS = {
  plantel: 'Evidencias del plantel',
};

const TIPOS_PERMITIDOS = ['application/pdf', 'image/jpeg', 'image/png'];
const MAX_MB = 10;

const EMPTY_SCHOOL_FORM = {
  cct: '',
  nombre: '',
  nivel: 'Primaria',
  turno: 'Matutino',
  localidad: '',
  ruta: '',
  sostenimiento: '',
  marginacion: '',
};

export default function Escuelas() {
  const { user } = useAuth();
  const canWrite = canManage(user?.rol);
  const canDelete = isAdmin(user?.rol);
  const [notice, setNotice] = useState(null);
  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  const [schools, setSchools] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [sostenimientoFilter, setSostenimientoFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [rutaFilter, setRutaFilter] = useState('all');
  const [exportando, setExportando] = useState(null);
  const [page, setPage] = useState(1);

  const [searchParams] = useSearchParams();
  const { hash } = useLocation();
  // ?cct= llega desde "Biblioteca Digital CCT" en Beneficiarios.
  const [activeCct, setActiveCct] = useState(() => searchParams.get('cct'));
  const [openFolders, setOpenFolders] = useState({});
  const [dragActive, setDragActive] = useState(false);
  const [catalogo, setCatalogo] = useState(null);
  const [uploadCategory, setUploadCategory] = useState('recepcion');
  const [uploadNotes, setUploadNotes] = useState('');
  // Repositorio real del CCT activo (GET /api/escuelas/:cct/documentos).
  const [docsEscuela, setDocsEscuela] = useState([]);
  const [docsLoading, setDocsLoading] = useState(false);
  // Desglose del plantel: alumnos activos del CCT y su expediente en el ciclo (GET /api/escuelas/:cct/alumnos).
  const [alumnosEscuela, setAlumnosEscuela] = useState(null);
  const [alumnosLoading, setAlumnosLoading] = useState(false);
  const [pendientes, setPendientes] = useState([]); // archivos elegidos, aún sin subir
  // Ciclo escolar del repositorio (?ciclo= desde un enlace; si no, el ciclo en curso).
  const [cicloSel, setCicloSel] = useState(() => searchParams.get('ciclo'));
  const [progreso, setProgreso] = useState(null); // { actual, total, pct } durante la subida
  const [viendo, setViendo] = useState(null);
  // Formulario del plantel: null = cerrado, 'nueva' = alta, objeto escuela = edición.
  const [formEscuela, setFormEscuela] = useState(null);

  const searchRef = useRef(null);
  const fileInputRef = useRef(null);
  const repoRef = useRef(null);

  // Catálogo único de tipos de documento (mismo que usa Registro por PDF).
  useEffect(() => {
    client
      .get('/documentos/catalogo')
      .then((r) => setCatalogo(r.data))
      .catch(() => setCatalogo({ padron: [], plantel: [] }));
  }, []);

  const carpetas = useMemo(() => {
    if (!catalogo) return [];
    const aCarpeta = (grupo) => (d) => ({
      categoria: d.clave,
      grupo,
      title: d.etiquetaNumerada || d.etiqueta,
      opcion: d.etiquetaNumerada || d.etiqueta,
      desc: d.descripcion,
      ...(ESTILO_CATEGORIA[d.clave] || ESTILO_CATEGORIA.recepcion),
    });
    return catalogo.plantel.map(aCarpeta('plantel'));
  }, [catalogo]);

  // Catálogo real de planteles: tabla `escuelas` (carga del padrón) + beneficiarios activos por CCT.
  useEffect(() => {
    client
      .get('/escuelas')
      .then((res) => setSchools(res.data))
      .catch(() => setLoadError('No se pudo cargar el catálogo de escuelas.'))
      .finally(() => setLoading(false));
  }, []);

  function showNotice(message, type = 'info') {
    setNotice({ message, type });
    setTimeout(() => setNotice(null), type === 'error' ? 7000 : 3000);
  }

  const levelCounts = useMemo(
    () => ({
      all: schools.length,
      Primaria: schools.filter((s) => s.nivel === 'Primaria').length,
      Preescolar: schools.filter((s) => s.nivel === 'Preescolar').length,
      Secundaria: schools.filter((s) => s.nivel === 'Secundaria').length,
    }),
    [schools]
  );
  const sostenimientos = useMemo(() => distintos(schools, 'sostenimiento'), [schools]);
  const turnos = useMemo(() => distintos(schools, 'turno'), [schools]);
  const rutas = useMemo(() => distintos(schools, 'ruta'), [schools]);
  const sinRuta = useMemo(() => schools.filter((s) => !s.ruta).length, [schools]);

  const filteredSchools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schools.filter((s) => {
      const matchesQuery = !q || `${s.cct} ${s.nombre} ${s.localidad || ''} ${s.ruta || ''}`.toLowerCase().includes(q);
      const matchesLevel = levelFilter === 'all' || s.nivel === levelFilter;
      const matchesSostenimiento = sostenimientoFilter === 'all' || s.sostenimiento === sostenimientoFilter;
      const matchesShift = shiftFilter === 'all' || s.turno === shiftFilter;
      const matchesRuta = rutaFilter === 'all' || (rutaFilter === SIN_RUTA ? !s.ruta : s.ruta === rutaFilter);
      return matchesQuery && matchesLevel && matchesSostenimiento && matchesShift && matchesRuta;
    });
  }, [schools, search, levelFilter, sostenimientoFilter, shiftFilter, rutaFilter]);

  useEffect(() => setPage(1), [search, levelFilter, sostenimientoFilter, shiftFilter, rutaFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredSchools.length / PAGE_SIZE));
  const pageRows = filteredSchools.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const activeSchool = useMemo(
    () => schools.find((s) => s.cct === activeCct) || schools[0] || null,
    [schools, activeCct]
  );

  function clearFilters() {
    setSearch('');
    setLevelFilter('all');
    setSostenimientoFilter('all');
    setShiftFilter('all');
    setRutaFilter('all');
    searchRef.current?.focus();
  }

  function selectCctFolder(cct) {
    setActiveCct(cct);
    setCicloSel(null); // cada plantel abre en el ciclo vigente
    repoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const cctRepositorio = activeSchool?.cct;

  async function loadDocsEscuela(cct) {
    setDocsLoading(true);
    try {
      const { data } = await client.get(`/escuelas/${encodeURIComponent(cct)}/documentos`);
      setDocsEscuela(data);
    } catch {
      setDocsEscuela([]);
      showNotice('No se pudieron cargar los documentos del plantel.', 'error');
    } finally {
      setDocsLoading(false);
    }
  }

  // Al cambiar de plantel: se cargan sus documentos y se descartan los archivos
  // pendientes, para que nunca se suban al CCT equivocado.
  useEffect(() => {
    setPendientes([]);
    if (cctRepositorio) loadDocsEscuela(cctRepositorio);
    else setDocsEscuela([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cctRepositorio]);

  // Acceso directo desde Beneficiarios (/escuelas#repositorio).
  useEffect(() => {
    if (!loading && hash === '#repositorio') {
      repoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading, hash]);

  const navigate = useNavigate();
  const cicloActual = catalogo?.cicloActual || null;
  const ciclo = cicloSel || cicloActual;

  // Alumnos del plantel en el ciclo consultado. Se recarga también cuando cambian los
  // documentos del CCT (un registro por PDF o un retiro actualiza el estado del expediente).
  useEffect(() => {
    if (!cctRepositorio || !ciclo) {
      setAlumnosEscuela(null);
      return undefined;
    }
    let vigente = true;
    setAlumnosLoading(true);
    client
      .get(`/escuelas/${encodeURIComponent(cctRepositorio)}/alumnos`, { params: { ciclo } })
      .then((r) => vigente && setAlumnosEscuela(r.data))
      .catch(() => vigente && setAlumnosEscuela(null))
      .finally(() => vigente && setAlumnosLoading(false));
    return () => {
      vigente = false;
    };
  }, [cctRepositorio, ciclo, docsEscuela]);

  // Ciclos del plantel: el ciclo en curso + los que ya tienen documentos (más reciente primero).
  const ciclosEscuela = useMemo(() => {
    const conteo = new Map();
    if (cicloActual) conteo.set(cicloActual, 0);
    if (cicloSel) conteo.set(cicloSel, conteo.get(cicloSel) || 0);
    docsEscuela.forEach((d) => conteo.set(d.ciclo_escolar, (conteo.get(d.ciclo_escolar) || 0) + 1));
    return [...conteo.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([c, n]) => ({ ciclo: c, total: n }));
  }, [docsEscuela, cicloActual, cicloSel]);

  // Ciclos históricos admitidos por el servidor (los dos anteriores al vigente),
  // solo para expedientes rezagados; los que ya tienen pestaña no se repiten.
  const ciclosAnteriores = useMemo(
    () => (catalogo?.ciclosHistoricos || []).filter((c) => !ciclosEscuela.some((x) => x.ciclo === c)),
    [catalogo, ciclosEscuela]
  );
  const esHistorico = Boolean(ciclo && cicloActual && ciclo !== cicloActual);

  // Carpetas de evidencias del ciclo seleccionado.
  const docsPorCategoria = useMemo(() => {
    const grupos = Object.fromEntries(carpetas.map((c) => [c.categoria, []]));
    docsEscuela.filter((d) => d.ciclo_escolar === ciclo).forEach((d) => grupos[d.categoria]?.push(d));
    return grupos;
  }, [docsEscuela, carpetas, ciclo]);

  function toggleFolder(catId) {
    setOpenFolders((prev) => ({ ...prev, [catId]: !prev[catId] }));
  }

  // Valida en el navegador (el backend vuelve a validar por contenido) y deja los
  // archivos en la lista de pendientes hasta "Confirmar Carga de Expediente".
  function handleFiles(files) {
    const lista = [...(files || [])];
    if (lista.length === 0) return;
    const validos = lista.filter((f) => TIPOS_PERMITIDOS.includes(f.type) && f.size <= MAX_MB * 1024 * 1024);
    const rechazados = lista.length - validos.length;
    setPendientes((prev) => [...prev, ...validos]);
    if (rechazados) showNotice(`${rechazados} archivo(s) rechazado(s): solo PDF, JPG o PNG de hasta ${MAX_MB} MB.`, 'error');
  }

  function quitarPendiente(indice) {
    setPendientes((prev) => prev.filter((_, i) => i !== indice));
  }

  function handleDragOver(e) {
    e.preventDefault();
    setDragActive(true);
  }

  function handleDragLeave(e) {
    e.preventDefault();
    setDragActive(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragActive(false);
    handleFiles(e.dataTransfer.files);
  }

  // Expedientes de alumnos: se abre el Registro por PDF con el CCT y el ciclo de esta
  // biblioteca ya fijados. Los PDF se procesan en cola, uno por alumno; el archivo
  // viaja en el estado de navegación, sin subirse dos veces.
  const registroPdfUrl = `/beneficiarios/registro-pdf?cct=${encodeURIComponent(cctRepositorio || '')}${
    esHistorico ? `&ciclo=${encodeURIComponent(ciclo)}` : ''
  }`;
  function registrarExpedientesPdf(files) {
    const lista = [...(files || [])];
    const pdfs = lista.filter((f) => (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) && f.size <= MAX_MB * 1024 * 1024);
    if (lista.length - pdfs.length) showNotice(`${lista.length - pdfs.length} archivo(s) omitido(s): solo PDF de hasta ${MAX_MB} MB.`, 'error');
    if (pdfs.length) navigate(registroPdfUrl, { state: { archivos: pdfs } });
  }

  async function submitUploadedEvidence() {
    if (!cctRepositorio || pendientes.length === 0 || progreso) return;
    const cct = cctRepositorio;
    const total = pendientes.length;
    let subidos = 0;
    const errores = [];
    for (let i = 0; i < total; i += 1) {
      const fd = new FormData();
      fd.append('categoria', uploadCategory);
      fd.append('ciclo_escolar', ciclo);
      if (uploadNotes.trim()) fd.append('descripcion', uploadNotes.trim());
      fd.append('archivo', pendientes[i]);
      setProgreso({ actual: i + 1, total, pct: 0 });
      try {
        await client.post(`/escuelas/${encodeURIComponent(cct)}/documentos`, fd, {
          onUploadProgress: (e) => e.total && setProgreso({ actual: i + 1, total, pct: Math.round((e.loaded / e.total) * 100) }),
        });
        subidos += 1;
      } catch (err) {
        errores.push(`${pendientes[i].name}: ${err.response?.data?.error || 'error al subir'}`);
      }
    }
    setProgreso(null);
    setPendientes([]);
    setUploadNotes('');
    await loadDocsEscuela(cct);
    setSchools((prev) => prev.map((s) => (s.cct === cct ? { ...s, documentos: (s.documentos || 0) + subidos } : s)));
    setOpenFolders((prev) => ({ ...prev, [uploadCategory]: true }));
    if (errores.length) showNotice(`${subidos} de ${total} archivo(s) subidos. ${errores[0]}`, 'error');
    else showNotice(`${subidos} archivo(s) anexado(s) al CCT ${cct}, ciclo ${ciclo}.`, 'success');
  }

  // Solo un plantel sin alumnos (incluidas bajas) ni documentos: el servidor lo
  // verifica (409 con el motivo) y deja el borrado en la auditoría forense.
  async function handleEscuelaDelete(s) {
    if (
      !window.confirm(
        `¿Eliminar del catálogo el CCT ${s.cct} (${s.nombre})?\n\nSolo es posible si no tiene alumnos ni documentos. La eliminación queda registrada en la Auditoría Forense.`
      )
    ) {
      return;
    }
    try {
      await client.delete(`/escuelas/${encodeURIComponent(s.cct)}`);
      setSchools((prev) => prev.filter((e) => e.cct !== s.cct));
      if (activeCct === s.cct) setActiveCct(null);
      showNotice(`CCT ${s.cct} eliminado del catálogo.`, 'success');
    } catch (err) {
      showNotice(err.response?.data?.error || 'No se pudo eliminar el plantel.', 'error');
    }
  }

  async function handleDocDelete(doc) {
    if (!window.confirm(`¿Quitar "${doc.nombre_original}" del repositorio? El archivo se conserva en el historial.`)) return;
    try {
      await client.delete(`/documentos/${doc.id}`);
      setDocsEscuela((prev) => prev.filter((d) => d.id !== doc.id));
      setSchools((prev) => prev.map((s) => (s.cct === doc.escuela_cct ? { ...s, documentos: Math.max(0, (s.documentos || 1) - 1) } : s)));
      showNotice('Documento quitado del repositorio.', 'success');
    } catch (err) {
      showNotice(err.response?.data?.error || 'No se pudo quitar el documento.', 'error');
    }
  }

  // Exportación real del catálogo filtrado (PDF o Excel .xlsx), emitida por el
  // servidor con folio y SHA-256 (POST /api/escuelas/exportar).
  async function exportarCatalogo(formato) {
    setExportando(formato);
    try {
      const filtros = {
        q: search.trim() || undefined,
        nivel: levelFilter !== 'all' ? levelFilter : undefined,
        sostenimiento: sostenimientoFilter !== 'all' ? sostenimientoFilter : undefined,
        turno: shiftFilter !== 'all' ? shiftFilter : undefined,
        ruta: rutaFilter !== 'all' ? rutaFilter : undefined,
      };
      const { folio } = await descargarExportacion('/escuelas/exportar', { formato, ...filtros });
      showNotice(`Catálogo exportado · folio ${folio}`, 'success');
    } catch (err) {
      showNotice(err.message, 'error');
    } finally {
      setExportando(null);
    }
  }

  // Lista nominal del plantel en PDF o Excel (POST /api/escuelas/:cct/alumnos/exportar).
  async function exportarAlumnos(cct, ciclo, formato) {
    try {
      const { folio } = await descargarExportacion(`/escuelas/${encodeURIComponent(cct)}/alumnos/exportar`, { formato, ciclo });
      showNotice(`Lista nominal exportada · folio ${folio}`, 'success');
    } catch (err) {
      showNotice(err.message, 'error');
    }
  }

  // El servidor devuelve la fila ya guardada (con sus conteos): se inserta o se
  // reemplaza en el catálogo en pantalla, que se mantiene ordenado por nombre.
  function handleEscuelaGuardada(escuela, esAlta) {
    setFormEscuela(null);
    setSchools((prev) =>
      [...prev.filter((s) => s.cct !== escuela.cct), escuela].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    );
    showNotice(
      esAlta ? `CCT ${escuela.cct} dado de alta en el catálogo.` : `Datos del CCT ${escuela.cct} actualizados.`,
      'success'
    );
  }

  return (
    <AppLayout>
      {notice && (
        <div
          className={`fixed right-6 top-20 z-[60] flex items-center gap-2 rounded px-4 py-3 text-sm font-medium shadow-lg ${
            notice.type === 'success'
              ? 'bg-status-success text-pure-white'
              : notice.type === 'error'
                ? 'bg-status-danger text-pure-white'
                : 'bg-on-surface text-pure-white'
          }`}
        >
          {notice.message}
        </div>
      )}

      <div className="flex w-full flex-col gap-space-lg pb-space-xl">
        {/* Encabezado Institucional */}
        <div className="flex flex-col justify-between gap-space-md md:flex-row md:items-center">
          <div className="flex flex-col gap-space-xs">
            <div className="flex items-center gap-space-xs font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
              <span>Coordinación de Alimentación Escolar</span>
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span className="font-semibold text-primary">Padrón de Sedes CCT</span>
            </div>
            <h1 className="font-headline-lg text-headline-lg font-bold tracking-tight text-on-surface">
              Gestión de Escuelas y Centros de Trabajo (CCT)
            </h1>
            <p className="max-w-3xl font-body-md text-body-md text-on-surface-variant">
              Supervisión de infraestructura escolar, control de inventario de raciones asignadas y resguardo legal
              de actas de recepción de desayunos escolares en el municipio de San Felipe del Progreso.
            </p>
          </div>
          <div className="flex items-center gap-space-sm self-start rounded-xl bg-surface-container-lowest px-space-md py-space-sm shadow-sm md:self-auto">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <span className="material-symbols-outlined text-[24px]">domain_verification</span>
            </div>
            <div className="flex flex-col">
              <span className="font-data-mono-lg text-data-mono-lg font-bold leading-tight text-primary">
                {schools.length}
              </span>
              <span className="font-label-sm text-label-sm font-medium text-on-surface-variant">
                Planteles Registrados
              </span>
            </div>
          </div>
        </div>

        {/* Barra de Herramientas Superior */}
        <div className="flex flex-col items-stretch justify-between gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm xl:flex-row xl:items-center">
          <div className="relative flex-1">
            <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">
              search
            </span>
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por Clave CCT (ej. 15EPR2390Z) o Nombre del Plantel..."
              className="h-11 w-full rounded-lg bg-surface-container-low pl-11 pr-4 font-body-md text-body-md text-on-surface transition-all placeholder:text-on-surface-variant/70 focus:bg-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <div className="flex flex-wrap items-center gap-space-sm sm:flex-nowrap">
            <button
              type="button"
              onClick={() => exportarCatalogo('xlsx')}
              disabled={Boolean(exportando)}
              title="Descargar el catálogo filtrado en Excel (.xlsx)"
              className="flex h-11 flex-1 items-center justify-center gap-space-xs rounded-lg bg-surface-container-low px-space-md font-label-md text-label-md text-on-surface shadow-sm transition-colors duration-200 hover:bg-surface-container disabled:cursor-wait disabled:opacity-60 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
            >
              <span className="material-symbols-outlined text-[20px] text-tertiary-container">{exportando === 'xlsx' ? 'progress_activity' : 'table_view'}</span>
              <span>Catálogo Excel</span>
            </button>
            <button
              type="button"
              onClick={() => exportarCatalogo('pdf')}
              disabled={Boolean(exportando)}
              title="Descargar el catálogo filtrado en PDF"
              className="flex h-11 flex-1 items-center justify-center gap-space-xs rounded-lg bg-surface-container-low px-space-md font-label-md text-label-md text-on-surface shadow-sm transition-colors duration-200 hover:bg-surface-container disabled:cursor-wait disabled:opacity-60 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
            >
              <span className="material-symbols-outlined text-[20px] text-status-danger">{exportando === 'pdf' ? 'progress_activity' : 'picture_as_pdf'}</span>
              <span>Catálogo PDF</span>
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={() => setFormEscuela('nueva')}
                className="flex h-11 flex-1 items-center justify-center gap-space-xs rounded-lg bg-primary-container px-space-md font-label-md text-label-md text-on-primary shadow-sm transition-[background-color,box-shadow] duration-200 hover:bg-deep-wine-dark hover:shadow-md active:scale-[0.98] sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
              >
                <span className="material-symbols-outlined text-[20px]">add_circle</span>
                <span>+ Nueva Escuela</span>
              </button>
            )}
          </div>
        </div>

        {/* Fila de Filtros Dinámicos */}
        <div className="flex flex-col gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
          <div className="flex flex-col justify-between gap-space-md xl:flex-row xl:items-center">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                Nivel Escolar
              </span>
              <div className="flex flex-wrap items-center gap-space-xs">
                {['all', 'Primaria', 'Preescolar', 'Secundaria'].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLevelFilter(lvl)}
                    className={`rounded-full px-space-md py-1.5 font-label-md text-label-md transition-all ${
                      levelFilter === lvl
                        ? 'bg-on-surface text-surface-container-lowest shadow-sm'
                        : `bg-surface-container-low hover:bg-surface-container ${LEVEL_PILL_COLOR[lvl]}`
                    }`}
                  >
                    {lvl === 'all' ? 'Todos' : lvl} ({levelCounts[lvl]})
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-space-md sm:flex-nowrap">
              <div className="flex w-full min-w-[170px] flex-col gap-space-xs sm:w-auto">
                <label htmlFor="sostenimientoFilter" className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                  Sostenimiento
                </label>
                <div className="relative">
                  <select
                    id="sostenimientoFilter"
                    value={sostenimientoFilter}
                    onChange={(e) => setSostenimientoFilter(e.target.value)}
                    className="h-10 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-low pl-3 pr-8 font-body-md text-body-md text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="all">Todos</option>
                    {sostenimientos.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[18px] text-on-surface-variant">
                    expand_more
                  </span>
                </div>
              </div>
              <div className="flex w-full min-w-[170px] flex-col gap-space-xs sm:w-auto">
                <label htmlFor="shiftFilter" className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                  Turno
                </label>
                <div className="relative">
                  <select
                    id="shiftFilter"
                    value={shiftFilter}
                    onChange={(e) => setShiftFilter(e.target.value)}
                    className="h-10 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-low pl-3 pr-8 font-body-md text-body-md text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="all">Todos los Turnos</option>
                    {turnos.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[18px] text-on-surface-variant">
                    expand_more
                  </span>
                </div>
              </div>
              <div className="flex w-full min-w-[170px] flex-col gap-space-xs sm:w-auto">
                <label htmlFor="rutaFilter" className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                  Ruta
                </label>
                <div className="relative">
                  <select
                    id="rutaFilter"
                    value={rutaFilter}
                    onChange={(e) => setRutaFilter(e.target.value)}
                    className="h-10 w-full cursor-pointer appearance-none rounded-lg bg-surface-container-low pl-3 pr-8 font-body-md text-body-md text-on-surface transition-colors hover:bg-surface-container focus:bg-pure-white focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="all">Todas las Rutas</option>
                    {rutas.map((r) => (
                      <option key={r} value={r}>
                        Ruta {r}
                      </option>
                    ))}
                    {sinRuta > 0 && <option value={SIN_RUTA}>Sin ruta ({sinRuta})</option>}
                  </select>
                  <span className="material-symbols-outlined pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[18px] text-on-surface-variant">
                    expand_more
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={clearFilters}
                title="Limpiar filtros"
                className="flex h-10 items-center justify-center gap-1 self-end rounded-lg px-space-sm font-label-md text-label-md text-on-surface-variant transition-colors hover:text-primary"
              >
                <span className="material-symbols-outlined text-[18px]">filter_alt_off</span>
                <span className="hidden xl:inline">Limpiar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Tabla Principal de Planteles */}
        <div className="flex flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-sm">
          <div className="flex items-center justify-between bg-surface-container-low px-space-md py-space-sm">
            <div className="flex items-center gap-space-xs">
              <span className="material-symbols-outlined text-[20px] text-primary">school</span>
              <span className="font-label-md text-label-md font-bold uppercase tracking-wide text-on-surface">
                Listado Oficial de Centros de Trabajo (CCT)
              </span>
            </div>
            <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
              Mostrando {filteredSchools.length} de {schools.length} planteles filtrados
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tabla-tarjetas w-full text-left">
              <thead>
                <tr className="bg-surface-container-high/60 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                  <th className="px-4 py-3">Clave CCT</th>
                  <th className="px-4 py-3">Nombre de la Escuela</th>
                  <th className="px-4 py-3">Nivel</th>
                  <th className="px-4 py-3">Sostenimiento</th>
                  <th className="px-4 py-3">Marginación 2020</th>
                  <th className="px-4 py-3 text-center">Beneficiarios</th>
                  <th className="px-4 py-3 text-center">Expediente Digital</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/40 font-body-md text-body-md">
                {loading &&
                  [0, 1, 2, 3, 4].map((i) => (
                    <tr key={i} aria-hidden="true">
                      {['w-24', 'w-44', 'w-20', 'w-16', 'w-16', 'mx-auto w-10', 'mx-auto w-24', 'ml-auto w-20'].map((w, j) => (
                        <td key={j} className="px-4 py-4">
                          <div className={`h-3.5 rounded bg-surface-container motion-safe:animate-pulse ${w}`} />
                        </td>
                      ))}
                    </tr>
                  ))}
                {!loading && loadError && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center font-body-sm text-body-sm text-status-danger">
                      {loadError}
                    </td>
                  </tr>
                )}
                {!loading && !loadError && pageRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12">
                      <div className="flex flex-col items-center gap-2 text-center text-on-surface-variant">
                        <span className="material-symbols-outlined text-[40px] text-outline-variant">school</span>
                        <p className="font-label-md text-label-md font-semibold text-on-surface">
                          No se encontraron planteles
                        </p>
                        <p className="max-w-sm font-body-sm text-body-sm">
                          Intente ajustar la búsqueda o los filtros de nivel, sostenimiento y turno.
                        </p>
                      </div>
                    </td>
                  </tr>
                )}
                {pageRows.map((s) => (
                  <tr key={s.cct} className="group transition-colors hover:bg-surface-container-low/60">
                    <td data-label="CCT" className="px-4 py-3.5 font-data-mono-md text-data-mono-md font-bold text-on-surface">
                      {s.cct}
                    </td>
                    <td data-label="Escuela" className="px-4 py-3.5">
                      <div className="flex flex-col">
                        <span className="font-semibold text-on-surface transition-colors group-hover:text-primary">
                          {s.nombre}
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Turno {s.turno || '—'} • {s.localidad || '—'} • {s.ruta ? `Ruta ${s.ruta}` : 'Sin ruta'}
                        </span>
                      </div>
                    </td>
                    <td data-label="Nivel" className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label-sm text-label-sm font-semibold ${LEVEL_BADGE[s.nivel]}`}
                      >
                        {s.nivel}
                      </span>
                    </td>
                    <td data-label="Sostenimiento" className="px-4 py-3.5 font-label-md text-label-md text-on-surface-variant">{s.sostenimiento || '—'}</td>
                    <td data-label="Marginación 2020" className="px-4 py-3.5">
                      {s.marginacion ? (
                        <span
                          className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-label-sm text-label-sm font-semibold ${
                            MARGINACION_BADGE[s.marginacion] || 'bg-surface-container text-on-surface'
                          }`}
                        >
                          {s.marginacion}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-label="Beneficiarios" className="px-4 py-3.5 text-center">
                      <span
                        className="font-data-mono-md text-data-mono-md font-semibold text-on-surface"
                        title={`Padrón oficial: ${s.num_beneficiarios ?? '—'} · Activos en el sistema: ${s.beneficiarios_activos}`}
                      >
                        {s.beneficiarios_activos.toLocaleString('es-MX')}
                      </span>
                    </td>
                    <td data-label="Expediente digital" className="px-4 py-3.5 text-center">
                      <button
                        type="button"
                        onClick={() => selectCctFolder(s.cct)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-surface-container px-2.5 py-1 font-label-sm text-label-sm font-semibold text-primary transition-all hover:bg-primary hover:text-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                      >
                        <span className="material-symbols-outlined text-[16px]">folder</span>
                        <span>{s.documentos ? `${s.documentos} evidencia${s.documentos === 1 ? '' : 's'}` : 'Ver plantel'}</span>
                      </button>
                    </td>
                    <td data-label="Acciones" className="px-4 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => selectCctFolder(s.cct)}
                          title="Ver Detalle"
                          className="rounded-lg p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                        >
                          <span className="material-symbols-outlined text-[20px]">visibility</span>
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => {
                              selectCctFolder(s.cct);
                              fileInputRef.current?.click();
                            }}
                            title="Subir Archivos"
                            className="rounded-lg p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            <span className="material-symbols-outlined text-[20px]">upload_file</span>
                          </button>
                        )}
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => setFormEscuela(s)}
                            title="Editar Datos"
                            className="rounded-lg p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            <span className="material-symbols-outlined text-[20px]">edit</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleEscuelaDelete(s)}
                            disabled={s.beneficiarios_activos > 0}
                            title={
                              s.beneficiarios_activos > 0
                                ? `No se puede eliminar: tiene ${s.beneficiarios_activos} alumno(s) activo(s)`
                                : 'Eliminar del catálogo'
                            }
                            aria-label={`Eliminar CCT ${s.cct}`}
                            className="rounded-lg p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-on-surface-variant"
                          >
                            <span className="material-symbols-outlined text-[20px]">delete</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-space-sm bg-surface-container-low p-space-md">
            <span className="font-body-sm text-body-sm text-on-surface-variant">
              Página {page} de {totalPages} • Fuente: padrón de escuelas importado
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded bg-surface-container px-3 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
              >
                Anterior
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .slice(Math.max(0, Math.min(page - 3, totalPages - 5)), Math.max(0, Math.min(page - 3, totalPages - 5)) + 5)
                .map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-current={n === page ? 'page' : undefined}
                  onClick={() => setPage(n)}
                  className={`flex h-8 w-8 items-center justify-center rounded font-label-sm text-label-sm transition-colors ${
                    n === page
                      ? 'bg-primary font-bold text-on-primary shadow-sm'
                      : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded bg-surface-container px-3 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>

        {/* PANEL INFERIOR: BIBLIOTECA DIGITAL POR CCT */}
        <section id="repositorio" ref={repoRef} className="flex scroll-mt-24 flex-col gap-space-lg rounded-xl bg-warm-sand/40 p-space-lg shadow-sm">
          <div className="flex flex-col justify-between gap-space-md md:flex-row md:items-center">
            <div className="flex items-center gap-space-sm">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-tertiary-container text-warm-sand shadow-sm">
                <span className="material-symbols-outlined text-[28px]">folder_special</span>
              </div>
              <div className="flex flex-col">
                <h2 className="font-headline-md text-headline-md font-bold tracking-tight text-on-surface">
                  Repositorio Digital del Plantel por CCT
                </h2>
                <span className="font-body-sm text-body-sm text-on-surface-variant">
                  Archivado digital oficial conforme a lineamientos de la Contraloría Social del Estado de México y
                  DIF Municipal.
                </span>
              </div>
            </div>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-space-xs self-start rounded-xl bg-surface-container-lowest px-space-md py-2 shadow-sm md:self-auto">
              <span className="font-label-sm text-label-sm font-semibold uppercase text-on-surface-variant">
                CCT Activo:
              </span>
              <span className="font-data-mono-md text-data-mono-md font-bold text-primary">{activeSchool?.cct || '—'}</span>
              <span className="text-on-surface-variant/40">|</span>
              <span className="min-w-0 max-w-full truncate font-label-sm text-label-sm font-medium text-on-surface sm:max-w-[200px]">
                {activeSchool?.nombre || 'Sin planteles cargados'}
              </span>
            </div>
          </div>

          {/* Biblioteca agrupada por CCT (plantel activo) y por ciclo escolar */}
          <div className="flex flex-wrap items-center gap-space-xs" role="tablist" aria-label="Ciclo escolar de la biblioteca">
            <span className="mr-1 font-label-sm text-label-sm font-bold uppercase tracking-wider text-on-surface-variant">Ciclo escolar:</span>
            {ciclosEscuela.map((c) => (
              <button
                key={c.ciclo}
                type="button"
                role="tab"
                aria-selected={c.ciclo === ciclo}
                onClick={() => setCicloSel(c.ciclo)}
                className={`flex items-center gap-1 rounded-full px-space-sm py-1 font-label-sm text-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                  c.ciclo === ciclo ? 'bg-primary-container text-on-primary shadow-sm' : 'bg-surface-container-lowest text-on-surface hover:bg-surface-container'
                }`}
              >
                {c.ciclo}
                {c.ciclo === cicloActual && <span className="font-normal opacity-80">(actual)</span>}
                <span className={`rounded-full px-1.5 font-data-mono-sm text-[11px] ${c.ciclo === ciclo ? 'bg-pure-white/20' : 'bg-surface-container'}`}>
                  {c.total}
                </span>
              </button>
            ))}
            {canWrite && ciclosAnteriores.length > 0 && (
              <select
                value=""
                onChange={(e) => e.target.value && setCicloSel(e.target.value)}
                aria-label="Consultar o archivar un ciclo anterior"
                className="h-8 min-w-[210px] cursor-pointer rounded-full border border-solid border-border-subtle bg-surface-container-lowest py-0 pl-space-md pr-space-lg font-label-sm text-label-sm leading-normal text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary-container"
              >
                {/* Marcador: se ve en el campo, pero no aparece en la lista desplegable. */}
                <option value="" disabled hidden>
                  Seleccionar Ciclo Histórico
                </option>
                {ciclosAnteriores.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>
          {esHistorico && (
            <div role="status" className="flex flex-wrap items-center gap-x-space-sm gap-y-1 font-body-sm text-[12px] text-status-warning">
              <span>
                Consultando el ciclo histórico <strong>{ciclo}</strong>. Lo que cargue aquí quedará en ese ciclo (expedientes rezagados).
              </span>
              <button
                type="button"
                onClick={() => setCicloSel(null)}
                className="rounded font-semibold text-primary underline underline-offset-2 hover:text-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
              >
                Volver al ciclo vigente {cicloActual}
              </button>
            </div>
          )}

          <AlumnosDelPlantel
            key={cctRepositorio || 'sin-cct'}
            datos={alumnosEscuela?.cct === cctRepositorio && alumnosEscuela?.ciclo === ciclo ? alumnosEscuela : null}
            cargando={alumnosLoading}
            canWrite={canWrite}
            registrarUrl={registroPdfUrl}
            onRegistrarPdfs={registrarExpedientesPdf}
            onExportar={(formato) => exportarAlumnos(cctRepositorio, ciclo, formato)}
            onVer={(a) => setViendo({ ...a.expediente, etiqueta: `Expediente de ${a.nombre} ${a.apellido_paterno} · Ciclo ${a.expediente.ciclo_escolar}` })}
          />

          <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-12">
            <div className={`flex flex-col gap-space-sm ${canWrite ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
              {carpetas.map((cat, i) => {
                const lista = docsPorCategoria[cat.categoria] || [];
                const abierta = Boolean(openFolders[cat.categoria]);
                const nuevoGrupo = i === 0 || carpetas[i - 1].grupo !== cat.grupo;
                return (
                  <Fragment key={cat.categoria}>
                  {nuevoGrupo && (
                    <h3 className={`font-label-sm text-label-sm font-bold uppercase tracking-wider text-primary-container ${i > 0 ? 'mt-space-sm' : ''}`}>
                      {GRUPOS[cat.grupo]}
                    </h3>
                  )}
                  <div className="group rounded-xl bg-surface-container-lowest shadow-sm transition-all hover:shadow-md">
                    <button
                      type="button"
                      onClick={() => toggleFolder(cat.categoria)}
                      aria-expanded={abierta}
                      aria-controls={`carpeta-${cat.categoria}`}
                      className="flex w-full items-start justify-between gap-space-sm rounded-xl p-space-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                    >
                      <div className="flex items-center gap-space-sm">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors ${cat.iconBg} ${cat.iconColor}`}>
                          <span aria-hidden="true" className="material-symbols-outlined text-[22px]">{cat.icon}</span>
                        </div>
                        <div className="flex flex-col">
                          <span className="font-label-md text-label-md font-bold text-on-surface transition-colors group-hover:text-primary">
                            {cat.title}
                          </span>
                          <span className="font-body-sm text-body-sm text-on-surface-variant">{cat.desc}</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="inline-flex items-center whitespace-nowrap rounded-full bg-surface-container px-2 py-0.5 font-data-mono-sm text-data-mono-sm font-semibold text-on-surface">
                          {docsLoading ? '…' : `${lista.length} archivo${lista.length === 1 ? '' : 's'}`}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`material-symbols-outlined text-[20px] text-on-surface-variant transition-transform duration-200 ${
                            abierta ? 'rotate-180' : ''
                          }`}
                        >
                          expand_more
                        </span>
                      </div>
                    </button>
                    {abierta && (
                      <div id={`carpeta-${cat.categoria}`} className="mx-space-md mb-space-md divide-y divide-border-subtle/50 border-t border-border-subtle/50">
                        {lista.length === 0 && (
                          <p className="py-space-sm font-body-sm text-body-sm text-on-surface-variant">
                            Sin documentos en esta categoría para el CCT {cctRepositorio || '—'} en el ciclo {ciclo || '—'}.
                          </p>
                        )}
                        {lista.map((d) => (
                          <div key={d.id} className="flex items-center justify-between gap-space-sm py-2 text-body-sm">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`material-symbols-outlined shrink-0 text-[18px] ${
                                  d.mime.startsWith('image/') ? 'text-secondary' : 'text-status-danger'
                                }`}
                              >
                                {d.mime.startsWith('image/') ? 'image' : 'picture_as_pdf'}
                              </span>
                              <div className="flex min-w-0 flex-col">
                                <span className="truncate font-medium text-on-surface">{d.nombre_original}</span>
                                {d.beneficiario_nombre && (
                                  <span className="truncate font-label-sm text-label-sm text-primary-container">
                                    Alumno: {d.beneficiario_nombre}
                                  </span>
                                )}
                                <span className="truncate font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                                  {formatoTamano(d.tamano_bytes)} • {d.creado_en?.slice(0, 10)} • Ciclo {d.ciclo_escolar}
                                  {d.descripcion ? ` • ${d.descripcion}` : ''}
                                </span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setViendo({ ...d, etiqueta: `${cat.opcion} · ${d.escuela_cct}` })}
                                aria-label={`Ver ${d.nombre_original}`}
                                title="Ver documento"
                                className="rounded p-1 text-primary transition-colors hover:bg-surface-container hover:text-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                              >
                                <span aria-hidden="true" className="material-symbols-outlined text-[18px]">visibility</span>
                              </button>
                              {canWrite && (
                                <button
                                  type="button"
                                  onClick={() => handleDocDelete(d)}
                                  aria-label={`Quitar ${d.nombre_original}`}
                                  title="Quitar documento"
                                  className="rounded p-1 text-on-surface-variant transition-colors hover:bg-error-container hover:text-status-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger"
                                >
                                  <span aria-hidden="true" className="material-symbols-outlined text-[18px]">delete</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  </Fragment>
                );
              })}
            </div>

            {canWrite && (
              <div className="flex flex-col gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm lg:col-span-5">
                <div className="flex items-center justify-between gap-space-sm">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-primary">cloud_upload</span>
                    <span className="font-label-md text-label-md font-bold uppercase tracking-wide text-on-surface">
                      Subir Nueva Evidencia Digital
                    </span>
                  </div>
                  <span className="whitespace-nowrap font-label-sm text-label-sm text-on-surface-variant">
                    PDF / JPG / PNG (máx. {MAX_MB} MB)
                  </span>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-label={`Seleccionar archivos para el CCT ${cctRepositorio || ''}`}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  className={`flex min-h-[160px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-space-lg text-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                    dragActive ? 'border-primary-container bg-warm-sand/30' : 'border-border-strong bg-surface-container-low hover:border-primary-container'
                  }`}
                >
                  <div className="pointer-events-none mb-space-sm flex h-14 w-14 items-center justify-center rounded-full bg-warm-sand/50 text-primary shadow-sm">
                    <span aria-hidden="true" className="material-symbols-outlined text-[32px]">upload</span>
                  </div>
                  <p className="pointer-events-none font-label-md text-label-md font-semibold text-on-surface">
                    Arrastra aquí los archivos o haz clic para examinar
                  </p>
                  <p className="pointer-events-none mt-1 font-body-sm text-body-sm text-on-surface-variant">
                    Se anexarán al CCT <strong className="text-primary">{cctRepositorio || '—'}</strong> con su huella SHA-256.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  multiple
                  onChange={(e) => {
                    handleFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {pendientes.length > 0 && (
                  <ul aria-label="Archivos por subir" className="flex flex-col gap-1">
                    {pendientes.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded bg-surface-container-low px-space-sm py-1.5">
                        <span className="truncate font-body-sm text-body-sm text-on-surface">{f.name}</span>
                        <span className="flex shrink-0 items-center gap-1">
                          <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">{formatoTamano(f.size)}</span>
                          <button
                            type="button"
                            onClick={() => quitarPendiente(i)}
                            disabled={Boolean(progreso)}
                            aria-label={`Quitar ${f.name} de la lista`}
                            className="rounded p-0.5 text-on-surface-variant transition-colors hover:text-status-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger disabled:opacity-40"
                          >
                            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">close</span>
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-col gap-space-sm">
                  <div>
                    <label htmlFor="uploadCategory" className="mb-1 block font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                      Categoría de Archivo
                    </label>
                    <select
                      id="uploadCategory"
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value)}
                      className="h-10 w-full rounded-lg bg-surface-container-low px-3 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                    >
                      {carpetas.map((c) => (
                        <option key={c.categoria} value={c.categoria}>
                          {c.opcion}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="uploadNotes" className="mb-1 block font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface-variant">
                      Observaciones o Período Escolar
                    </label>
                    <input
                      id="uploadNotes"
                      type="text"
                      maxLength={255}
                      value={uploadNotes}
                      onChange={(e) => setUploadNotes(e.target.value)}
                      placeholder="Ej. Recepción Quincena 2 Noviembre 2024"
                      className="h-10 w-full rounded-lg bg-surface-container-low px-3 font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>

                  <p className="font-body-sm text-[12px] text-on-surface-variant">
                    Destino: CCT <strong className="text-primary">{cctRepositorio || '—'}</strong> · Ciclo escolar{' '}
                    <strong className="text-primary">{ciclo || '—'}</strong>
                  </p>

                  {progreso && (
                    <div className="flex flex-col gap-1">
                      <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                        Subiendo {progreso.actual} de {progreso.total} · {progreso.pct}%
                      </span>
                      <div
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progreso.pct}
                        aria-label="Progreso de subida"
                        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
                      >
                        <div className="h-full rounded-full bg-primary-container transition-[width] duration-200" style={{ width: `${progreso.pct}%` }} />
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={submitUploadedEvidence}
                    disabled={!cctRepositorio || pendientes.length === 0 || Boolean(progreso)}
                    className="mt-space-xs flex h-11 w-full items-center justify-center gap-space-xs rounded-lg bg-primary-container font-label-md text-label-md font-semibold text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${progreso ? 'motion-safe:animate-spin' : ''}`}>
                      {progreso ? 'progress_activity' : 'send'}
                    </span>
                    <span>
                      {progreso
                        ? 'Subiendo…'
                        : pendientes.length > 0
                          ? `Confirmar Carga de Evidencia (${pendientes.length})`
                          : 'Confirmar Carga de Evidencia'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {viendo && <VisorDocumento doc={viendo} onClose={() => setViendo(null)} />}

      {formEscuela && (
        <EscuelaModal
          escuela={formEscuela === 'nueva' ? null : formEscuela}
          onClose={() => setFormEscuela(null)}
          onSaved={handleEscuelaGuardada}
        />
      )}
    </AppLayout>
  );
}

// Desglose del plantel: todos sus alumnos activos (ligados al CCT por el padrón o por
// el Registro por PDF) y si ya tienen su Expediente Integral en el ciclo consultado.
const FILTROS_ALUMNOS = [
  { id: 'todos', label: 'Todos' },
  { id: 'con', label: 'Con expediente' },
  { id: 'pendientes', label: 'Pendientes' },
];

function AlumnosDelPlantel({ datos, cargando, canWrite, registrarUrl, onRegistrarPdfs, onVer, onExportar }) {
  const [filtro, setFiltro] = useState('todos');
  const [exportando, setExportando] = useState(null);
  async function exportar(formato) {
    setExportando(formato);
    try {
      await onExportar(formato);
    } finally {
      setExportando(null);
    }
  }
  const inputPdfRef = useRef(null);
  const [busqueda, setBusqueda] = useState('');
  const visibles = useMemo(() => {
    const q = busqueda.trim().toUpperCase();
    return (datos?.alumnos || []).filter((a) => {
      if (filtro === 'con' && !a.expediente) return false;
      if (filtro === 'pendientes' && a.expediente) return false;
      if (!q) return true;
      return [a.nombre, a.apellido_paterno, a.apellido_materno, a.curp].filter(Boolean).join(' ').toUpperCase().includes(q);
    });
  }, [datos, filtro, busqueda]);
  const avance = datos?.total ? Math.round((datos.conExpediente / datos.total) * 100) : 0;
  const conteo = { todos: datos?.total ?? 0, con: datos?.conExpediente ?? 0, pendientes: datos?.pendientes ?? 0 };

  return (
    <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
      <div className="flex flex-col justify-between gap-space-sm md:flex-row md:items-center">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="material-symbols-outlined text-[22px] text-primary">groups</span>
          <div className="flex flex-col">
            <span className="font-label-md text-label-md font-bold uppercase tracking-wide text-on-surface">Alumnos del plantel</span>
            <span className="font-body-sm text-[12px] text-on-surface-variant">
              {datos
                ? `${datos.total.toLocaleString('es-MX')} alumnos activos · ${datos.conExpediente.toLocaleString('es-MX')} con Expediente Integral en el ciclo ${datos.ciclo}`
                : cargando
                  ? 'Cargando alumnos…'
                  : 'No se pudo cargar el desglose de alumnos.'}
            </span>
          </div>
        </div>
        <div className="flex flex-col items-stretch gap-space-xs sm:flex-row sm:items-center">
          {datos?.total > 0 && (
            <div className="flex min-w-[180px] flex-col gap-1" aria-label={`Avance de digitalización: ${avance} %`}>
              <span className="text-right font-data-mono-sm text-data-mono-sm font-semibold text-primary-container">{avance} % digitalizado</span>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-container">
                <div className="h-full rounded-full bg-status-success transition-[width] duration-500" style={{ width: `${avance}%` }} />
              </div>
            </div>
          )}
          {datos?.total > 0 && (
            <div className="flex shrink-0 items-center gap-1 rounded-lg bg-surface-container-low p-1" aria-label="Exportar lista nominal">
              {[
                ['xlsx', 'table_view', 'text-status-success', 'Excel'],
                ['pdf', 'picture_as_pdf', 'text-status-danger', 'PDF'],
              ].map(([formato, icono, color, texto]) => (
                <button
                  key={formato}
                  type="button"
                  onClick={() => exportar(formato)}
                  disabled={Boolean(exportando)}
                  title={`Descargar la lista nominal del plantel (ciclo ${datos.ciclo}) en ${texto}`}
                  className="flex h-8 items-center gap-1 rounded bg-pure-white px-space-sm font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-container disabled:cursor-wait disabled:opacity-60"
                >
                  <span aria-hidden="true" className={`material-symbols-outlined text-[16px] ${color}`}>
                    {exportando === formato ? 'progress_activity' : icono}
                  </span>
                  {texto}
                </button>
              ))}
            </div>
          )}
          {canWrite && (
            <>
              {/* Uno o varios PDF (uno por alumno): se revisan en cola en el Registro por PDF. */}
              <button
                type="button"
                onClick={() => inputPdfRef.current?.click()}
                className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg bg-primary-container px-space-md font-label-md text-label-md font-semibold text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[18px]">document_scanner</span>
                Registrar expedientes por PDF
              </button>
              <input
                ref={inputPdfRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="hidden"
                aria-label="Seleccionar PDF de expedientes de alumnos"
                onChange={(e) => {
                  onRegistrarPdfs(e.target.files);
                  e.target.value = '';
                }}
              />
            </>
          )}
        </div>
      </div>

      {datos?.total > 0 && (
        <>
          <div className="flex flex-col gap-space-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filtrar alumnos por expediente">
              {FILTROS_ALUMNOS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={filtro === f.id}
                  onClick={() => setFiltro(f.id)}
                  className={`flex items-center gap-1 rounded-full px-space-sm py-1 font-label-sm text-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                    filtro === f.id ? 'bg-primary-container text-on-primary shadow-sm' : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                  }`}
                >
                  {f.label}
                  <span className={`rounded-full px-1.5 font-data-mono-sm text-[11px] ${filtro === f.id ? 'bg-pure-white/20' : 'bg-surface-container'}`}>
                    {conteo[f.id].toLocaleString('es-MX')}
                  </span>
                </button>
              ))}
            </div>
            <label className="relative flex items-center sm:w-64">
              <span aria-hidden="true" className="material-symbols-outlined pointer-events-none absolute left-2 text-[18px] text-on-surface-variant">search</span>
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar alumno o CURP"
                aria-label="Buscar alumno o CURP en el plantel"
                className="h-9 w-full rounded-full border border-solid border-border-subtle bg-surface-container-lowest pl-8 pr-space-sm font-body-sm text-body-sm text-on-surface outline-none focus:border-primary-container focus:ring-2 focus:ring-primary-fixed/70"
              />
            </label>
          </div>

          <ul className="m-0 flex max-h-[420px] list-none flex-col divide-y divide-border-subtle/50 overflow-y-auto overscroll-contain p-0" aria-label="Alumnos del plantel">
            {visibles.length === 0 && (
              <li className="py-space-sm font-body-sm text-body-sm text-on-surface-variant">Ningún alumno coincide con el filtro.</li>
            )}
            {visibles.map((a) => {
              const nombre = [a.nombre, a.apellido_paterno, a.apellido_materno].filter(Boolean).join(' ');
              const otroPlantel = a.expediente?.escuela_cct && a.expediente.escuela_cct !== datos.cct;
              return (
                <li key={a.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-space-sm">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`material-symbols-outlined shrink-0 text-[18px] ${a.expediente ? 'text-status-success' : 'text-on-surface-variant/60'}`}
                    >
                      {a.expediente ? 'task_alt' : 'radio_button_unchecked'}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <Link
                        to={`/beneficiarios/${a.id}#expediente-digital`}
                        className="truncate font-label-md text-label-md font-semibold text-on-surface no-underline hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                      >
                        {nombre}
                      </Link>
                      <span className="truncate font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                        {a.curp}
                        {a.grado ? ` • ${a.grado}°${a.grupo ? ` "${a.grupo}"` : ''}` : ''}
                        {otroPlantel ? ` • archivado en ${a.expediente.escuela_cct}` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                    {a.expediente ? (
                      <>
                        <span className="rounded-full bg-status-success/10 px-2 py-0.5 font-label-sm text-label-sm font-semibold text-status-success">
                          Expediente {a.expediente.creado_en?.slice(0, 10)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onVer(a)}
                          aria-label={`Ver expediente de ${nombre}`}
                          title="Ver expediente"
                          className="rounded p-1 text-primary transition-colors hover:bg-surface-container hover:text-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                        >
                          <span aria-hidden="true" className="material-symbols-outlined text-[18px]">visibility</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="rounded-full bg-surface-container px-2 py-0.5 font-label-sm text-label-sm text-on-surface-variant">Pendiente</span>
                        {canWrite && (
                          <Link
                            to={registrarUrl}
                            title="Registrar su expediente por PDF en este plantel"
                            aria-label={`Registrar expediente de ${nombre} por PDF`}
                            className="rounded p-1 text-primary no-underline transition-colors hover:bg-surface-container hover:text-deep-wine-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">upload_file</span>
                          </Link>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {datos?.total === 0 && <p className="font-body-sm text-body-sm text-on-surface-variant">Este plantel no tiene alumnos activos en el padrón.</p>}
    </div>
  );
}

// Alta (escuela = null → POST /api/escuelas) o edición (PUT /api/escuelas/:cct) de un
// plantel. La clave CCT solo se captura en el alta: es el identificador con el que se
// archivan alumnos y documentos, y en la edición queda de solo lectura.
function EscuelaModal({ escuela, onClose, onSaved }) {
  const esAlta = !escuela;
  const [form, setForm] = useState(() =>
    esAlta
      ? EMPTY_SCHOOL_FORM
      : Object.fromEntries(Object.keys(EMPTY_SCHOOL_FORM).map((k) => [k, escuela[k] ?? '']))
  );
  const [guardando, setGuardando] = useState(false);
  const [errores, setErrores] = useState([]);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !guardando) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, guardando]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  const cctInvalido = esAlta && form.cct !== '' && !CCT_RE.test(form.cct);

  async function handleSubmit(e) {
    e.preventDefault();
    if (guardando) return;
    if (esAlta && !CCT_RE.test(form.cct)) {
      setErrores(['La clave CCT debe tener el formato SEP de 10 caracteres, p. ej. 15DPR1234X.']);
      return;
    }
    setGuardando(true);
    setErrores([]);
    try {
      const { cct, ...datos } = form;
      const res = esAlta
        ? await client.post('/escuelas', { cct, ...datos })
        : await client.put(`/escuelas/${encodeURIComponent(escuela.cct)}`, datos);
      onSaved(res.data, esAlta);
    } catch (err) {
      const data = err.response?.data;
      // 422 trae la lista completa ("campo: motivo"); 409 (CCT duplicado), 403 y 404 solo `error`.
      setErrores(
        data?.errores?.length
          ? data.errores.map((m) => m.replace(/^\w+: /, ''))
          : [data?.error || 'No se pudo guardar el plantel. Intente de nuevo.']
      );
      setGuardando(false);
    }
  }

  const etiqueta = 'mb-1 block font-label-sm text-label-sm font-semibold uppercase text-on-surface-variant';
  const control = 'h-10 w-full rounded-lg bg-surface-container-low px-3 font-body-md text-body-md text-on-surface';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && !guardando && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="escuela-modal-titulo"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-space-md overflow-y-auto rounded-xl bg-surface-container-lowest p-space-md shadow-xl sm:p-space-lg"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-space-xs">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-container text-on-primary">
              <span className="material-symbols-outlined text-[24px]">{esAlta ? 'domain_add' : 'edit_note'}</span>
            </div>
            <div>
              <h3 id="escuela-modal-titulo" className="font-headline-sm text-headline-sm font-bold text-on-surface">
                {esAlta ? 'Alta de Nuevo Centro de Trabajo (CCT)' : `Editar Datos del CCT ${escuela.cct}`}
              </h3>
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                Municipio de San Felipe del Progreso
              </span>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={guardando} aria-label="Cerrar" className="p-1 text-on-surface-variant hover:text-on-surface">
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-space-md">
          <div className="mt-space-xs grid grid-cols-1 gap-space-md md:grid-cols-2">
            <div>
              <label htmlFor="escuela-cct" className={etiqueta}>
                Clave CCT *
              </label>
              <input
                id="escuela-cct"
                required
                maxLength={10}
                value={form.cct}
                readOnly={!esAlta}
                onChange={(e) => set('cct', e.target.value.toUpperCase().replace(/\s/g, ''))}
                placeholder="15DPR1234X"
                aria-invalid={cctInvalido}
                aria-describedby="escuela-cct-ayuda"
                className={`h-10 w-full rounded-lg px-3 font-data-mono-md text-data-mono-md uppercase text-on-surface ${
                  esAlta ? 'bg-surface-container-low' : 'cursor-not-allowed bg-surface-container text-on-surface-variant'
                } ${cctInvalido ? 'ring-2 ring-status-danger' : ''}`}
              />
              <span id="escuela-cct-ayuda" className={`mt-1 block font-label-sm text-[11px] ${cctInvalido ? 'text-status-danger' : 'text-on-surface-variant'}`}>
                {esAlta
                  ? cctInvalido
                    ? 'Formato: 2 dígitos, 3 letras, 4 dígitos y 1 letra o dígito.'
                    : '10 caracteres, formato SEP.'
                  : 'La clave CCT no se modifica.'}
              </span>
            </div>
            <div>
              <label htmlFor="escuela-nombre" className={etiqueta}>
                Nombre Oficial del Plantel *
              </label>
              <input
                id="escuela-nombre"
                required
                maxLength={255}
                value={form.nombre}
                onChange={(e) => set('nombre', e.target.value)}
                placeholder="Nombre completo"
                className={control}
              />
            </div>
            <div>
              <label htmlFor="escuela-nivel" className={etiqueta}>
                Nivel Escolar *
              </label>
              <select id="escuela-nivel" value={form.nivel} onChange={(e) => set('nivel', e.target.value)} className={control}>
                {NIVELES.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="escuela-turno" className={etiqueta}>
                Turno *
              </label>
              <select id="escuela-turno" value={form.turno} onChange={(e) => set('turno', e.target.value)} className={control}>
                {TURNOS.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="escuela-localidad" className={etiqueta}>
                Comunidad / Localidad *
              </label>
              <input
                id="escuela-localidad"
                required
                maxLength={255}
                value={form.localidad}
                onChange={(e) => set('localidad', e.target.value)}
                placeholder="Ej. San Nicolás"
                className={control}
              />
            </div>
            <div>
              <label htmlFor="escuela-ruta" className={etiqueta}>
                Ruta de distribución
              </label>
              <input
                id="escuela-ruta"
                maxLength={50}
                value={form.ruta}
                onChange={(e) => set('ruta', e.target.value.toUpperCase())}
                placeholder="Ej. RUTA 3 o NORTE"
                className={control}
              />
            </div>
            <div>
              <label htmlFor="escuela-sostenimiento" className={etiqueta}>
                Sostenimiento
              </label>
              <select
                id="escuela-sostenimiento"
                value={form.sostenimiento}
                onChange={(e) => set('sostenimiento', e.target.value)}
                className={control}
              >
                <option value="">Sin dato</option>
                {SOSTENIMIENTOS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="escuela-marginacion" className={etiqueta}>
                Marginación 2020
              </label>
              <select
                id="escuela-marginacion"
                value={form.marginacion}
                onChange={(e) => set('marginacion', e.target.value)}
                className={control}
              >
                <option value="">Sin dato</option>
                {MARGINACIONES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
          </div>

          {errores.length > 0 && (
            <div role="alert" className="flex items-start gap-2 rounded-lg bg-error-container px-3 py-2 text-on-error-container">
              <span className="material-symbols-outlined text-[20px]">error</span>
              <ul className="font-body-sm text-body-sm">
                {errores.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-space-sm border-t border-border-subtle/30 pt-space-md">
            <button
              type="button"
              onClick={onClose}
              disabled={guardando}
              className="h-10 rounded-lg bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando || cctInvalido}
              className="h-10 rounded-lg bg-primary-container px-space-md font-label-md text-label-md font-semibold text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark disabled:cursor-not-allowed disabled:opacity-60"
            >
              {guardando ? 'Guardando…' : esAlta ? 'Guardar Plantel' : 'Guardar Cambios'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
