import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import client from '../api/client.js';
import AppLayout, { initialsOf } from '../components/AppLayout.jsx';
import ContenidoExpediente from '../components/ContenidoExpediente.jsx';
import VisorDocumento, { formatoTamano } from '../components/VisorDocumento.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { canManage } from '../utils/roles.js';
import { ESTADOS_REGISTRO, EstadoRegistroBadge } from '../components/EstadoRegistro.jsx';

// Etapas del trámite en orden; la baja se muestra aparte.
const ETAPAS = ['preregistro', 'registro_completo', 'documentacion_entregada'];

// Avance del registro del alumno: etapa actual y lo que falta para la siguiente.
// El estado y los faltantes los calcula el backend (services/estadoRegistro.js).
function AvanceRegistro({ estado, faltantes = [] }) {
  const indice = ETAPAS.indexOf(estado);
  return (
    <section aria-label="Avance del registro" className="mb-space-lg w-full rounded-xl bg-pure-white p-space-lg shadow-sm">
      <div className="mb-space-md flex flex-wrap items-center justify-between gap-space-sm">
        <div className="flex items-center gap-space-sm">
          <span className="material-symbols-outlined text-[22px] text-primary">timeline</span>
          <h2 className="font-headline-sm text-headline-sm text-on-surface">Avance del Registro</h2>
        </div>
        <EstadoRegistroBadge estado={estado} />
      </div>
      {estado === 'baja' ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          El alumno está dado de baja del padrón. Al reactivarse, su estado se vuelve a calcular con sus datos y su expediente.
        </p>
      ) : (
        <>
          <ol className="grid grid-cols-1 gap-space-sm sm:grid-cols-3">
            {ETAPAS.map((etapa, i) => {
              const hecha = i <= indice;
              return (
                <li
                  key={etapa}
                  aria-current={i === indice ? 'step' : undefined}
                  className={`flex items-start gap-space-sm rounded-lg p-space-sm ${
                    i === indice ? 'bg-primary-fixed/40' : hecha ? 'bg-surface-container-low' : 'bg-surface-container-lowest ring-1 ring-border-subtle'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-label-md text-label-md ${
                      hecha ? 'bg-primary-container text-on-primary' : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {hecha ? <span className="material-symbols-outlined text-[16px]">check</span> : i + 1}
                  </span>
                  <div className="flex flex-col">
                    <span className={`font-label-md text-label-md ${hecha ? 'text-on-surface' : 'text-on-surface-variant'}`}>
                      {ESTADOS_REGISTRO[etapa].etiqueta}
                    </span>
                    <span className="font-body-sm text-[12px] text-on-surface-variant">{ESTADOS_REGISTRO[etapa].descripcion}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          {faltantes.length > 0 && (
            <p className="mt-space-md flex items-start gap-space-xs font-body-sm text-body-sm text-status-warning">
              <span className="material-symbols-outlined text-[18px]">info</span>
              <span>
                Para el registro completo falta: <strong>{faltantes.join(', ')}</strong>. Se completa con el Registro por PDF del
                Formato DIFEM o editando la ficha.
              </span>
            </p>
          )}
          {estado === 'registro_completo' && (
            <p className="mt-space-md flex items-start gap-space-xs font-body-sm text-body-sm text-on-surface-variant">
              <span className="material-symbols-outlined text-[18px]">upload_file</span>
              <span>Falta archivar el Expediente Integral del ciclo escolar vigente.</span>
            </p>
          )}
        </>
      )}
    </section>
  );
}

const CASO_STATUS_STYLE = {
  abierto: { label: 'Pendiente', badge: 'bg-amber-50 text-status-warning', dot: 'bg-status-warning' },
  en_proceso: { label: 'En Proceso', badge: 'bg-blue-50 text-status-info', dot: 'bg-status-info' },
  cerrado: { label: 'Resuelto', badge: 'bg-green-50 text-status-success', dot: 'bg-status-success' },
};

// Íconos por tipo; los nombres y qué documentos integran el expediente vienen del
// catálogo único del backend (GET /api/documentos/catalogo). Todo lo oficial del
// alumno se concentra en el Expediente Integral de Registro; las categorías retiradas
// solo aparecen si el ciclo conserva un archivo anterior con ellas.
const ICONO_DOCUMENTO = {
  formato_registro: 'assignment_ind',
  constancia_curp_alumno: 'badge',
  constancia_curp_tutor: 'family_restroom',
  cedula_padron: 'monitor_weight',
};
const GRUPOS_EXPEDIENTE = { padron: 'Documentos oficiales del padrón' };

function edadDe(fecha) {
  if (!fecha) return null;
  const nac = new Date(fecha);
  if (Number.isNaN(nac.getTime())) return null;
  const hoy = new Date();
  let anios = hoy.getFullYear() - nac.getFullYear();
  let meses = hoy.getMonth() - nac.getMonth();
  if (hoy.getDate() < nac.getDate()) meses -= 1;
  if (meses < 0) {
    anios -= 1;
    meses += 12;
  }
  return { anios, meses };
}

function imcDe(peso, talla) {
  const p = Number(peso);
  const tCm = Number(talla);
  if (!p || !tCm) return null;
  const tM = tCm / 100;
  const imc = p / (tM * tM);
  let diagnostico = 'Normopeso';
  let color = 'bg-status-success';
  if (imc < 14) {
    diagnostico = 'Bajo Peso';
    color = 'bg-status-danger';
  } else if (imc >= 20) {
    diagnostico = 'Sobrepeso';
    color = 'bg-status-warning';
  }
  return { valor: imc.toFixed(1), diagnostico, color };
}

export default function BeneficiarioDetalle() {
  const { user } = useAuth();
  const canWrite = canManage(user?.rol);
  const { id } = useParams();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [beneficiario, setBeneficiario] = useState(null);
  const [casos, setCasos] = useState([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  // Historial de expedientes: documentos vigentes de TODOS los ciclos escolares
  // (GET /beneficiarios/:id/documentos); la vista muestra un ciclo a la vez.
  const [docsTodos, setDocsTodos] = useState([]);
  const [cicloSel, setCicloSel] = useState(null);
  const [subiendo, setSubiendo] = useState({}); // categoría -> porcentaje de subida
  const [viendo, setViendo] = useState(null); // documento abierto en el visor
  const [escuela, setEscuela] = useState(null);
  const [notice, setNotice] = useState(null); // { tipo: 'ok' | 'error', texto }
  const [catalogo, setCatalogo] = useState(null);

  useEffect(() => {
    client
      .get('/documentos/catalogo')
      .then((r) => setCatalogo(r.data))
      .catch(() => setCatalogo({ padron: [] }));
  }, []);

  const cicloActual = catalogo?.cicloActual || null;
  const ciclo = cicloSel || cicloActual;

  // Ciclos con expediente + el ciclo en curso, del más reciente al más antiguo.
  const ciclos = useMemo(() => {
    const conteo = new Map();
    if (cicloActual) conteo.set(cicloActual, 0);
    if (cicloSel) conteo.set(cicloSel, 0); // ciclo histórico elegido, aunque aún no tenga documentos
    docsTodos.forEach((d) => conteo.set(d.ciclo_escolar, (conteo.get(d.ciclo_escolar) || 0) + 1));
    return [...conteo.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([c, n]) => ({ ciclo: c, total: n }));
  }, [docsTodos, cicloActual, cicloSel]);

  // Ciclos históricos admitidos por el servidor (los dos anteriores al vigente) que
  // aún no tienen expediente: solo para digitalizar expedientes rezagados.
  const ciclosAnteriores = useMemo(
    () => (catalogo?.ciclosHistoricos || []).filter((c) => !ciclos.some((x) => x.ciclo === c)),
    [catalogo, ciclos]
  );

  const docs = useMemo(
    () => Object.fromEntries(docsTodos.filter((d) => d.ciclo_escolar === ciclo).map((d) => [d.categoria, d])),
    [docsTodos, ciclo]
  );

  const docCategorias = useMemo(() => {
    if (!catalogo) return [];
    const aCategoria = (grupo) => (d) => ({
      key: d.clave,
      label: d.etiquetaNumerada || d.etiqueta,
      contenido: d.contenido,
      nota: d.nota,
      icon: ICONO_DOCUMENTO[d.clave] || 'description',
      grupo,
    });
    // Categorías retiradas del padrón: solo aparecen si el ciclo tiene un archivo
    // anterior con ellas (consulta y retiro; ya no aceptan cargas nuevas).
    const historicas = (catalogo.historicas || [])
      .filter((h) => docs[h.clave])
      .map((h) => ({ key: h.clave, label: `${h.etiqueta} (archivo anterior)`, icon: ICONO_DOCUMENTO[h.clave] || 'description', grupo: 'padron', historica: true }));
    return [
      ...catalogo.padron.map(aCategoria('padron')),
      ...historicas,
    ];
  }, [catalogo, docs]);
  const categoriasVigentes = docCategorias.filter((c) => !c.historica);

  async function loadDocs() {
    const { data } = await client.get(`/beneficiarios/${id}/documentos`);
    setDocsTodos(data);
  }

  // Tras subir o quitar un documento: el expediente del ciclo cambia el estado de registro.
  async function loadDocsYEstado() {
    const [, b] = await Promise.all([loadDocs(), client.get(`/beneficiarios/${id}`)]);
    setBeneficiario(b.data);
  }

  async function load() {
    try {
      const [b, c] = await Promise.all([
        client.get(`/beneficiarios/${id}`),
        client.get(`/beneficiarios/${id}/casos`),
        loadDocs(),
      ]);
      setBeneficiario(b.data);
      setCasos(c.data);
      // Turno y datos del plantel desde el catálogo real (tabla escuelas).
      if (b.data.escuela_cct) {
        client
          .get('/escuelas', { params: { q: b.data.escuela_cct } })
          .then((r) => setEscuela(r.data.find((e) => e.cct === b.data.escuela_cct) || null))
          .catch(() => {});
      }
    } catch {
      setError('No se pudo cargar la información del beneficiario.');
    }
  }

  useEffect(() => {
    setCicloSel(null); // cada beneficiario abre en el ciclo vigente
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Acceso directo desde la tabla de Beneficiarios (/beneficiarios/:id#expediente-digital).
  useEffect(() => {
    if (beneficiario && hash === '#expediente-digital') {
      document.getElementById('expediente-digital')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [beneficiario, hash]);

  async function handleDelete() {
    if (!window.confirm('¿Confirma el procedimiento de baja de este beneficiario del padrón activo?')) return;
    await client.delete(`/beneficiarios/${id}`);
    navigate('/beneficiarios');
  }

  function copyCurp() {
    if (!beneficiario?.curp) return;
    navigator.clipboard?.writeText(beneficiario.curp).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function flashNotice(texto, tipo = 'ok') {
    setNotice({ texto, tipo });
    setTimeout(() => setNotice(null), tipo === 'error' ? 4500 : 2600);
  }

  async function handleDocSelected(key, label, file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      flashNotice(`"${file.name}" excede el límite de 10 MB.`, 'error');
      return;
    }
    const fd = new FormData();
    fd.append('categoria', key);
    fd.append('ciclo_escolar', ciclo);
    fd.append('archivo', file);
    setSubiendo((s) => ({ ...s, [key]: 0 }));
    try {
      await client.post(`/beneficiarios/${id}/documentos`, fd, {
        onUploadProgress: (e) => e.total && setSubiendo((s) => ({ ...s, [key]: Math.round((e.loaded / e.total) * 100) })),
      });
      await loadDocsYEstado();
      flashNotice(`Se anexó "${file.name}" a ${label} (ciclo ${ciclo}).`);
    } catch (err) {
      flashNotice(err.response?.data?.error || `No se pudo subir "${file.name}".`, 'error');
    } finally {
      setSubiendo((s) => {
        const { [key]: _omit, ...resto } = s;
        return resto;
      });
    }
  }

  async function handleDocDelete(doc, label) {
    if (!window.confirm(`¿Quitar "${doc.nombre_original}" de ${label}? El archivo se conserva en el historial.`)) return;
    try {
      await client.delete(`/documentos/${doc.id}`);
      await loadDocsYEstado();
      flashNotice(`Se quitó el documento de ${label}.`);
    } catch (err) {
      flashNotice(err.response?.data?.error || 'No se pudo quitar el documento.', 'error');
    }
  }

  if (error) {
    return (
      <AppLayout>
        <div className="rounded bg-error-container px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container">
          {error}
        </div>
      </AppLayout>
    );
  }

  if (!beneficiario) {
    return (
      <AppLayout>
        <div className="flex items-center gap-2 rounded bg-pure-white p-space-lg text-on-surface-variant shadow-sm">
          <span className="material-symbols-outlined animate-spin">progress_activity</span>
          <span>Cargando expediente digital...</span>
        </div>
      </AppLayout>
    );
  }

  const nombreCompleto = [beneficiario.nombre, beneficiario.apellido_paterno, beneficiario.apellido_materno]
    .filter(Boolean)
    .join(' ');
  const edad = edadDe(beneficiario.fecha_nacimiento);
  const imc = imcDe(beneficiario.peso, beneficiario.talla);
  const telefonoTutor = (beneficiario.tutor_telefono || '').replace(/\D/g, '');

  return (
    <AppLayout>
      {notice && (
        <div
          role={notice.tipo === 'error' ? 'alert' : 'status'}
          className={`fixed bottom-6 right-6 z-[60] flex max-w-md items-center gap-2 rounded-lg px-space-md py-space-sm text-pure-white shadow-xl ${
            notice.tipo === 'error' ? 'bg-status-danger' : 'bg-deep-wine-dark'
          }`}
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-warm-sand">
            {notice.tipo === 'error' ? 'error' : 'check_circle'}
          </span>
          <span className="font-label-md text-label-md">{notice.texto}</span>
        </div>
      )}

      {viendo && <VisorDocumento doc={viendo} onClose={() => setViendo(null)} />}

      <div className="flex w-full flex-col">
        {/* Navegación de expediente */}
        <nav className="mb-space-md flex flex-wrap items-center justify-between gap-space-sm">
          <div className="flex flex-wrap items-center gap-space-sm">
            <Link
              to="/beneficiarios"
              className="inline-flex items-center gap-space-xs rounded bg-pure-white px-space-md py-space-sm font-label-md text-label-md text-primary-container shadow-sm transition-colors hover:bg-surface-container"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span>Volver al Padrón</span>
            </Link>
            <div className="hidden items-center gap-space-xs rounded bg-surface-container-high px-space-sm py-1 font-label-sm text-label-sm text-on-surface-variant md:flex">
              <span>Padrón Municipal</span>
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span>Ciclo {ciclo || cicloActual || '—'}</span>
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              <span className="font-bold text-primary-container">Expediente Digital</span>
            </div>
          </div>
          <div className="flex items-center gap-space-sm">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-space-xs rounded bg-pure-white px-space-md py-space-sm font-label-md text-label-md text-tertiary shadow-sm transition-colors hover:bg-surface-container"
            >
              <span className="material-symbols-outlined text-[18px]">print</span>
              <span className="hidden sm:inline">Imprimir Ficha</span>
            </button>
            {canWrite && (
              <Link
                to={`/beneficiarios/${id}/editar`}
                className="inline-flex items-center gap-space-xs rounded bg-primary-container px-space-md py-space-sm font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark"
              >
                <span className="material-symbols-outlined text-[18px]">edit</span>
                <span>Actualizar Datos</span>
              </Link>
            )}
          </div>
        </nav>

        {/* Header institucional */}
        <section className="relative mb-space-lg w-full overflow-hidden rounded-xl bg-pure-white p-space-lg shadow-sm">
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-warm-sand/15 blur-xl" />
          <div className="relative z-10 flex flex-col items-start justify-between gap-space-lg lg:flex-row lg:items-center">
            <div className="flex w-full flex-col items-start gap-space-lg sm:flex-row sm:items-center lg:w-auto">
              <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full bg-primary-container font-headline-lg text-headline-lg text-on-primary shadow-md">
                {initialsOf(nombreCompleto) || '—'}
              </div>
              <div className="flex flex-col">
                <div className="mb-1 flex flex-wrap items-center gap-space-xs">
                  <span
                    className={`rounded px-space-sm py-0.5 font-label-sm text-label-sm uppercase tracking-wider text-pure-white ${
                      beneficiario.activo ? 'bg-secondary' : 'bg-outline'
                    }`}
                  >
                    {beneficiario.activo ? 'Activo en Padrón' : 'Baja del Padrón'}
                  </span>
                  <span className="rounded bg-surface-container-highest px-space-sm py-0.5 font-data-mono-sm text-data-mono-sm text-primary">
                    #DIF-{String(beneficiario.id).padStart(5, '0')}
                  </span>
                  <EstadoRegistroBadge estado={beneficiario.estado_registro} className="!py-0.5" />
                </div>
                <h1 className="font-headline-lg text-headline-lg leading-tight text-primary">{nombreCompleto}</h1>
                <div className="mt-space-xs flex flex-wrap items-center gap-space-md text-on-surface-variant">
                  {beneficiario.curp && (
                    <div className="flex items-center gap-space-xs rounded bg-surface-container-low px-space-sm py-1">
                      <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">CURP:</span>
                      <span className="font-data-mono-md text-data-mono-md font-semibold tracking-wider text-on-surface">
                        {beneficiario.curp}
                      </span>
                      <button
                        type="button"
                        onClick={copyCurp}
                        title="Copiar CURP al portapapeles"
                        className="ml-1 p-0.5 text-on-surface-variant transition-colors hover:text-primary"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {copied ? 'check' : 'content_copy'}
                        </span>
                      </button>
                    </div>
                  )}
                  {edad && (
                    <div className="flex items-center gap-1 font-body-sm text-body-sm">
                      <span className="material-symbols-outlined text-[16px] text-warm-sand">cake</span>
                      <span>
                        {edad.anios} años y {edad.meses} meses
                      </span>
                    </div>
                  )}
                  {beneficiario.municipio && (
                    <div className="flex items-center gap-1 font-body-sm text-body-sm">
                      <span className="material-symbols-outlined text-[16px] text-warm-sand">pin_drop</span>
                      <span>{beneficiario.municipio}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-space-sm lg:w-auto">
              <div className="flex flex-col rounded-lg bg-surface-container-low p-space-sm">
                <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Casos Registrados</span>
                <span className="font-data-mono-lg text-data-mono-lg font-bold text-primary">{casos.length}</span>
                <span className="font-body-xs text-[11px] text-on-surface-variant">Historial de apoyos</span>
              </div>
              <div className="flex flex-col rounded-lg bg-surface-container-low p-space-sm">
                <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Grado y Grupo</span>
                <span className="font-label-md text-label-md text-on-surface">
                  {beneficiario.grado ? `${beneficiario.grado}° "${beneficiario.grupo || '—'}"` : '—'}
                </span>
                <span className="font-body-xs text-[11px] text-on-surface-variant">Ciclo escolar vigente</span>
              </div>
            </div>
          </div>
        </section>

        <AvanceRegistro estado={beneficiario.estado_registro} faltantes={beneficiario.faltantes_registro} />

        <div className="grid w-full grid-cols-1 gap-space-lg lg:grid-cols-12">
          {/* Columna izquierda */}
          <div className="flex flex-col gap-space-lg lg:col-span-6">
            <article className="overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="flex items-center justify-between bg-surface-container-low px-space-lg py-space-md">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-[22px] text-primary">school</span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">Datos del Plantel Educativo</h2>
                </div>
                {beneficiario.escuela_cct && (
                  <span className="rounded bg-warm-sand/30 px-space-sm py-0.5 font-data-mono-sm text-data-mono-sm font-semibold text-tertiary-container">
                    CCT ASIGNADO
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-space-md p-space-lg">
                <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Centro de Trabajo (CCT)
                    </span>
                    <span className="mt-0.5 font-data-mono-md text-data-mono-md font-bold text-primary">
                      {beneficiario.escuela_cct || 'No asignado'}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Nombre de la Escuela
                    </span>
                    <span className="mt-0.5 font-label-md text-label-md text-on-surface">
                      {beneficiario.escuela_nombre || escuela?.nombre || '—'}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Grado y Grupo
                    </span>
                    <span className="mt-0.5 font-body-md text-body-md font-semibold text-on-surface">
                      {beneficiario.grado ? `${beneficiario.grado}° Grupo "${beneficiario.grupo || '—'}"` : '—'}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Turno
                    </span>
                    <span className="mt-0.5 font-body-md text-body-md text-on-surface">{escuela?.turno || 'No disponible'}</span>
                  </div>
                </div>
              </div>
            </article>

            <article className="overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="flex items-center justify-between bg-surface-container-low px-space-lg py-space-md">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-[22px] text-primary">monitor_weight</span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    Evaluación Antropométrica y Somatometría
                  </h2>
                </div>
              </div>
              <div className="flex flex-col gap-space-lg p-space-lg">
                <div className="grid grid-cols-2 gap-space-sm sm:grid-cols-4">
                  <div className="flex flex-col rounded-lg bg-surface-container-low p-space-md text-center">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Peso Actual</span>
                    <div className="mt-1 flex items-baseline justify-center gap-1">
                      <span className="font-headline-md text-headline-md text-primary">
                        {beneficiario.peso || '—'}
                      </span>
                      {beneficiario.peso && (
                        <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">kg</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col rounded-lg bg-surface-container-low p-space-md text-center">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Talla Actual</span>
                    <div className="mt-1 flex items-baseline justify-center gap-1">
                      <span className="font-headline-md text-headline-md text-primary">
                        {beneficiario.talla || '—'}
                      </span>
                      {beneficiario.talla && (
                        <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">cm</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col rounded-lg bg-surface-container-low p-space-md text-center">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">IMC Calculado</span>
                    <div className="mt-1 flex items-baseline justify-center gap-1">
                      <span className="font-headline-md text-headline-md text-primary">{imc?.valor || '—'}</span>
                      {imc && <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">kg/m²</span>}
                    </div>
                  </div>
                  <div className="flex flex-col justify-between rounded-lg bg-surface-container-low p-space-md text-center">
                    <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Diagnóstico</span>
                    {imc ? (
                      <span
                        className={`rounded px-space-xs py-1 font-label-sm text-label-sm text-pure-white ${imc.color}`}
                      >
                        {imc.diagnostico}
                      </span>
                    ) : (
                      <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">Sin datos</span>
                    )}
                  </div>
                </div>
                <div className="flex items-start gap-space-sm rounded bg-surface-container p-space-sm">
                  <span className="material-symbols-outlined mt-0.5 text-[20px] text-tertiary">info</span>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    El diagnóstico es una referencia simplificada calculada a partir del IMC (peso/talla²). El
                    seguimiento histórico bimestral y la clasificación por percentil de la NOM-043 requieren
                    registros somatométricos periódicos que aún no se capturan en el sistema.
                  </p>
                </div>
              </div>
            </article>
          </div>

          {/* Columna derecha */}
          <div className="flex flex-col gap-space-lg lg:col-span-6">
            <article className="overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="flex items-center justify-between bg-surface-container-low px-space-lg py-space-md">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-[22px] text-primary">family_restroom</span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">Datos del Tutor Legal</h2>
                </div>
              </div>
              <div className="flex flex-col gap-space-md p-space-lg">
                <div className="flex flex-col items-start justify-between gap-space-md pb-space-sm sm:flex-row sm:items-center">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Padre, Madre o Tutor Legal
                    </span>
                    <span className="font-headline-sm text-headline-sm text-on-surface">
                      {beneficiario.tutor_nombre || 'No registrado'}
                    </span>
                  </div>
                  {beneficiario.tutor_curp && (
                    <div className="flex items-end gap-1 sm:flex-col">
                      <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">CURP Tutor</span>
                      <span className="rounded bg-surface-container-low px-space-sm py-1 font-data-mono-md text-data-mono-md text-on-surface">
                        {beneficiario.tutor_curp}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex flex-col items-start justify-between gap-space-md rounded-lg bg-surface-container-low p-space-md sm:flex-row sm:items-center">
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Contacto Telefónico
                    </span>
                    <span className="font-data-mono-lg text-data-mono-lg font-semibold text-on-surface">
                      {beneficiario.tutor_telefono || 'No registrado'}
                    </span>
                  </div>
                  {telefonoTutor && (
                    <div className="flex w-full items-center gap-space-xs sm:w-auto">
                      <a
                        href={`tel:${telefonoTutor}`}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-pure-white px-space-md py-space-sm font-label-md text-label-md text-primary shadow-sm transition-colors hover:bg-surface-container sm:flex-initial"
                      >
                        <span className="material-symbols-outlined text-[18px]">call</span>
                        <span>Llamar</span>
                      </a>
                      <a
                        href={`https://wa.me/52${telefonoTutor}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-status-success px-space-md py-space-sm font-label-md text-label-md text-pure-white shadow-sm transition-opacity hover:opacity-90 sm:flex-initial"
                      >
                        <span className="material-symbols-outlined text-[18px]">chat</span>
                        <span>WhatsApp</span>
                      </a>
                    </div>
                  )}
                </div>
                <div className="flex flex-col">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                    Domicilio Particular Declarado
                  </span>
                  <p className="mt-0.5 font-body-md text-body-md text-on-surface">
                    {beneficiario.direccion || 'Sin domicilio capturado.'}
                  </p>
                </div>
                {beneficiario.notas && (
                  <div className="flex flex-col">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                      Notas
                    </span>
                    <p className="mt-0.5 font-body-md text-body-md text-on-surface">{beneficiario.notas}</p>
                  </div>
                )}
              </div>
            </article>

            <article id="expediente-digital" className="scroll-mt-24 overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="flex flex-col gap-space-sm bg-surface-container-low px-space-lg py-space-md">
                <div className="flex items-center justify-between gap-space-sm">
                  <div className="flex items-center gap-space-sm">
                    <span aria-hidden="true" className="material-symbols-outlined text-[22px] text-primary">history_edu</span>
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">Historial de Expedientes Digitales</h2>
                  </div>
                  <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                    {categoriasVigentes.filter((c) => docs[c.key]).length} / {categoriasVigentes.length} Digitalizados
                  </span>
                </div>
                {/* Un expediente por ciclo escolar: cambiar de ciclo nunca modifica los anteriores. */}
                <div className="flex flex-wrap items-center gap-space-xs" role="tablist" aria-label="Ciclo escolar del expediente">
                  {ciclos.map((c) => (
                    <button
                      key={c.ciclo}
                      type="button"
                      role="tab"
                      aria-selected={c.ciclo === ciclo}
                      onClick={() => setCicloSel(c.ciclo)}
                      className={`flex items-center gap-1 rounded-full px-space-sm py-1 font-label-sm text-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                        c.ciclo === ciclo ? 'bg-primary-container text-on-primary shadow-sm' : 'bg-pure-white text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      Ciclo {c.ciclo}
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
                      aria-label="Digitalizar expediente de un ciclo anterior"
                      className="h-8 min-w-[210px] cursor-pointer rounded-full border border-solid border-border-subtle bg-pure-white py-0 pl-space-md pr-space-lg font-label-sm text-label-sm leading-normal text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary-container"
                    >
                      {/* Marcador: se ve en el campo, pero no aparece en la lista desplegable. */}
                      <option value="" disabled hidden>
                        Seleccionar Ciclo Histórico
                      </option>
                      {ciclosAnteriores.map((c) => (
                        <option key={c} value={c}>
                          Ciclo {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {ciclo && ciclo !== cicloActual && (
                  <div role="status" className="flex flex-wrap items-center gap-x-space-sm gap-y-1 font-body-sm text-[12px] text-status-warning">
                    <span>
                      Consultando el ciclo histórico <strong>{ciclo}</strong>. Lo que suba aquí quedará registrado en ese ciclo (expediente rezagado).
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
              </div>
              <div className="flex flex-col gap-space-sm p-space-lg">
                {docCategorias.map((cat, i) => {
                  const doc = docs[cat.key];
                  const progreso = subiendo[cat.key];
                  const enSubida = progreso !== undefined;
                  const nuevoGrupo = i === 0 || docCategorias[i - 1].grupo !== cat.grupo;
                  return (
                    <Fragment key={cat.key}>
                    {nuevoGrupo && (
                      <h3 className={`font-label-sm text-label-sm font-bold uppercase tracking-wider text-primary-container ${i > 0 ? 'mt-space-sm' : ''}`}>
                        {GRUPOS_EXPEDIENTE[cat.grupo]}
                      </h3>
                    )}
                    <div
                      className="flex flex-col gap-space-sm rounded-lg bg-surface-container-low p-space-md transition-colors hover:bg-surface-container"
                    >
                      <div className="flex flex-col items-start justify-between gap-space-sm sm:flex-row sm:items-center">
                        <div className="flex min-w-0 items-center gap-space-md">
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded ${
                              doc ? 'bg-status-success/15 text-status-success' : 'bg-primary-fixed text-primary'
                            }`}
                          >
                            <span aria-hidden="true" className="material-symbols-outlined text-[24px]">
                              {doc?.mime?.startsWith('image/') ? 'image' : cat.icon}
                            </span>
                          </div>
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate font-label-md text-label-md text-on-surface">{cat.label}</span>
                            {cat.contenido && <ContenidoExpediente contenido={cat.contenido} nota={cat.nota} />}
                            <span className="truncate font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                              {doc
                                ? `${doc.nombre_original} • ${formatoTamano(doc.tamano_bytes)} • ${doc.creado_en?.slice(0, 10)}${doc.escuela_cct ? ` • CCT ${doc.escuela_cct}` : ''}`
                                : 'Sin archivo anexado'}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-space-xs self-end sm:self-center">
                          {doc && (
                            <button
                              type="button"
                              onClick={() => setViendo({ ...doc, etiqueta: `${cat.label} · Ciclo ${doc.ciclo_escolar}` })}
                              className="inline-flex items-center gap-1 rounded bg-pure-white px-space-sm py-1 font-label-sm text-label-sm text-on-surface shadow-sm transition-colors hover:bg-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                            >
                              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">visibility</span>
                              <span>Ver</span>
                            </button>
                          )}
                          {canWrite && !cat.historica && (
                            <label
                              className={`inline-flex items-center gap-1 rounded bg-pure-white px-space-sm py-1 font-label-sm text-label-sm text-primary shadow-sm transition-colors focus-within:ring-2 focus-within:ring-primary-container ${
                                enSubida ? 'cursor-wait opacity-60' : 'cursor-pointer hover:bg-surface-variant'
                              }`}
                            >
                              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">cloud_upload</span>
                              <span>{doc ? 'Reemplazar' : 'Subir'}</span>
                              <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                className="sr-only"
                                disabled={enSubida}
                                aria-label={`${doc ? 'Reemplazar' : 'Subir'} ${cat.label}`}
                                onChange={(e) => {
                                  handleDocSelected(cat.key, cat.label, e.target.files?.[0]);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          )}
                          {canWrite && doc && (
                            <button
                              type="button"
                              onClick={() => handleDocDelete(doc, cat.label)}
                              aria-label={`Quitar ${cat.label}`}
                              title="Quitar documento"
                              className="flex h-7 w-7 items-center justify-center rounded bg-error-container text-status-danger transition-colors hover:bg-status-danger hover:text-pure-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger"
                            >
                              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {enSubida && (
                        <div
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={progreso}
                          aria-label={`Subiendo ${cat.label}`}
                          className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-high"
                        >
                          <div
                            className="h-full rounded-full bg-primary-container transition-[width] duration-200"
                            style={{ width: `${progreso}%` }}
                          />
                        </div>
                      )}
                    </div>
                    </Fragment>
                  );
                })}
              </div>
            </article>

            <article className="overflow-hidden rounded-xl bg-pure-white shadow-sm">
              <div className="flex items-center justify-between bg-surface-container-low px-space-lg py-space-md">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-[22px] text-primary">history_toggle_off</span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">Casos y Apoyos Registrados</h2>
                </div>
                {canWrite && (
                  <Link
                    to={`/casos/nuevo?beneficiario_id=${id}`}
                    className="inline-flex items-center gap-1 rounded bg-primary-container px-space-sm py-1 font-label-sm text-label-sm text-on-primary transition-colors hover:bg-deep-wine-dark"
                  >
                    <span className="material-symbols-outlined text-[16px]">add</span>
                    <span>Nuevo Caso</span>
                  </Link>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="tabla-tarjetas w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-warm-sand/35 text-primary-container">
                      <th className="px-space-md py-2 font-label-sm text-label-sm uppercase tracking-wider">Tipo de Apoyo</th>
                      <th className="px-space-md py-2 text-center font-label-sm text-label-sm uppercase tracking-wider">Estado</th>
                      <th className="px-space-md py-2 text-right font-label-sm text-label-sm uppercase tracking-wider">Fecha</th>
                      <th className="px-space-md py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {casos.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-space-md py-6 text-center font-body-sm text-body-sm text-on-surface-variant">
                          Sin casos registrados para este beneficiario.
                        </td>
                      </tr>
                    )}
                    {casos.map((c, i) => {
                      const style = CASO_STATUS_STYLE[c.estado] || CASO_STATUS_STYLE.abierto;
                      return (
                        <tr
                          key={c.id}
                          className={`transition-colors hover:bg-surface-container-low ${
                            i % 2 === 0 ? 'bg-pure-white' : 'bg-surface-container-low/40'
                          }`}
                        >
                          <td data-label="Tipo de apoyo" className="px-space-md py-2.5 font-body-sm text-body-sm text-on-surface">{c.tipo_apoyo}</td>
                          <td data-label="Estado" className="px-space-md py-2.5 text-center">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-label-sm text-label-sm font-semibold ${style.badge}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                              {style.label}
                            </span>
                          </td>
                          <td data-label="Fecha" className="px-space-md py-2.5 text-right font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                            {c.fecha_apertura?.slice(0, 10) || '—'}
                          </td>
                          <td data-label="Acciones" className="px-space-md py-2.5 text-right">
                            <Link to={`/casos/${c.id}`} className="font-label-sm text-label-sm text-primary hover:underline">
                              Ver
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </article>
          </div>
        </div>

        {/* Pie de auditoría y acciones */}
        <div className="mt-space-lg flex flex-col items-center justify-between gap-space-md rounded-xl bg-pure-white p-space-md shadow-sm sm:flex-row">
          <div className="flex items-center gap-space-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[20px] text-primary">update</span>
            <span className="font-body-sm text-body-sm">
              Última actualización del expediente:{' '}
              <strong>{beneficiario.actualizado_en?.slice(0, 16).replace('T', ' ') || '—'}</strong>
            </span>
          </div>
          <div className="flex w-full items-center justify-end gap-space-sm sm:w-auto">
            {canWrite && beneficiario.activo === 1 && (
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex items-center gap-1 rounded bg-error-container px-space-md py-space-sm font-label-md text-label-md text-on-error-container transition-colors hover:bg-error hover:text-on-error"
              >
                <span className="material-symbols-outlined text-[18px]">person_off</span>
                <span>Procedimiento de Baja</span>
              </button>
            )}
            <Link
              to="/beneficiarios"
              className="inline-flex items-center gap-1 rounded bg-surface-container-high px-space-md py-space-sm font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-dim"
            >
              <span>Concluir Revisión</span>
            </Link>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
