import { useCallback, useEffect, useRef, useState } from 'react';
import AppLayout from '../components/AppLayout.jsx';
import client from '../api/client.js';

// Auditoría Forense: bitácora real (tabla `auditoria`, GET /api/auditoria, solo
// Administrador). Cada alta, edición, baja o carga del padrón la registra el
// backend en la misma transacción que el cambio; la tabla es inmutable (triggers)
// y sus eventos van encadenados por SHA-256 (GET /api/auditoria/verificar).

const PAGE_SIZE = 10;

const ACCIONES = {
  ALTA: { etiqueta: 'Alta', badge: 'bg-status-success/15 text-status-success', dot: 'bg-status-success' },
  EDICION: { etiqueta: 'Edición', badge: 'bg-warm-sand text-on-surface', dot: 'bg-warm-sand' },
  BAJA: { etiqueta: 'Baja', badge: 'bg-secondary text-pure-white', dot: 'bg-secondary' },
  REACTIVACION: { etiqueta: 'Reactivación', badge: 'bg-primary-fixed text-primary', dot: 'bg-primary' },
  ELIMINACION: { etiqueta: 'Retiro', badge: 'bg-status-danger/15 text-status-danger', dot: 'bg-status-danger' },
  CARGA: { etiqueta: 'Carga', badge: 'bg-surface-container-highest text-on-surface', dot: 'bg-on-surface-variant' },
};

// Estados de registro del beneficiario en la bitácora (services/estadoRegistro.js).
const ETIQUETA_ESTADO = {
  preregistro: 'Preregistro',
  registro_completo: 'Registro completo',
  documentacion_entregada: 'Documentación entregada',
  baja: 'Baja',
};
const valorCampo = (campo, v) => (campo === 'estado_registro' && v ? ETIQUETA_ESTADO[v] || v : v);

const TABLAS = { beneficiarios: 'Beneficiarios', documentos: 'Documentos', escuelas: 'Escuelas', usuarios: 'Usuarios', reportes_emitidos: 'Reportes', casos: 'Casos', notas_caso: 'Notas de caso' };
const ROLES = { admin: 'Administrador', operador: 'Operador', consultor: 'Consultor' };
const ORIGENES = {
  formulario: 'Formulario de beneficiario',
  registro_manual: 'Registro manual',
  edicion_ficha: 'Edición de ficha',
  registro_pdf: 'Registro por PDF',
  alta_manual: 'Alta manual de plantel',
  edicion_manual: 'Edición de plantel',
  eliminacion_plantel: 'Eliminación de plantel',
  carga_entrega: 'Carga de entrega del padrón',
  emision_reporte: 'Emisión de reporte oficial',
  alta_usuario: 'Alta de usuario',
  edicion_usuario: 'Edición de usuario',
  baja_usuario: 'Suspensión de usuario',
  reactivacion_usuario: 'Reactivación de usuario',
  restablecer_contrasena: 'Contraseña restablecida por el Administrador',
  cambio_contrasena: 'Cambio de contraseña por el propio usuario',
  seguimiento_caso: 'Seguimiento de casos',
};

const ETIQUETA_CAMPO = {
  nombre: 'Nombre(s)', apellido_paterno: 'Primer apellido', apellido_materno: 'Segundo apellido', curp: 'CURP',
  fecha_nacimiento: 'Fecha de nacimiento', genero: 'Género', telefono: 'Teléfono', direccion: 'Dirección', municipio: 'Municipio',
  escuela_cct: 'CCT', escuela_nombre: 'Escuela', grado: 'Grado', grupo: 'Grupo', peso: 'Peso (kg)', talla: 'Talla (cm)',
  tutor_nombre: 'Nombre del tutor', tutor_curp: 'CURP del tutor', tutor_telefono: 'Teléfono del tutor', activo: 'Activo',
  estado_civil: 'Estado civil', nivel_socioeconomico: 'Nivel socioeconómico', notas: 'Notas',
  cct: 'CCT', localidad: 'Localidad', ruta: 'Ruta', nivel: 'Nivel', turno: 'Turno', sostenimiento: 'Sostenimiento', marginacion: 'Marginación',
  cargo: 'Cargo', email: 'Correo', rol: 'Rol',
  estado_registro: 'Estado de registro',
  num_beneficiarios: 'Beneficiarios (padrón)', folio: 'Folio',
  tipo_apoyo: 'Tipo de apoyo', estado: 'Estado del caso', prioridad: 'Prioridad', responsable: 'Responsable',
  fecha_cierre: 'Fecha de cierre', descripcion: 'Descripción',
};

function fechaHora(valor) {
  return valor ? String(valor).slice(0, 19).replace('T', ' ') : '—';
}

function downloadCsv(filename, rows) {
  const csv = rows.map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function referencia(e) {
  const ref = e.detalles?.referencia;
  if (e.accion === 'CARGA') return ref || 'Carga del padrón';
  return ref || `${TABLAS[e.tabla_afectada] || e.tabla_afectada} #${e.registro_id}`;
}

export default function AuditoriaForense() {
  const [filtros, setFiltros] = useState({ usuario: '', tabla: '', desde: '', hasta: '', acciones: [] });
  const [aplicados, setAplicados] = useState(filtros);
  const [page, setPage] = useState(1);
  const [datos, setDatos] = useState({ total: 0, filas: [], totales: {}, usuarios: [] });
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [inspecting, setInspecting] = useState(null);
  const [notice, setNotice] = useState('');
  const [verificacion, setVerificacion] = useState(null);
  const [lastRefresh, setLastRefresh] = useState(() => new Date());
  const timerNotice = useRef(null);

  const flash = useCallback((msg) => {
    window.clearTimeout(timerNotice.current);
    setNotice(msg);
    timerNotice.current = window.setTimeout(() => setNotice(''), 3500);
  }, []);
  useEffect(() => () => window.clearTimeout(timerNotice.current), []);

  const parametros = useCallback(
    (extra = {}) => ({
      usuario: aplicados.usuario || undefined,
      tabla: aplicados.tabla || undefined,
      desde: aplicados.desde || undefined,
      hasta: aplicados.hasta || undefined,
      acciones: aplicados.acciones.length ? aplicados.acciones.join(',') : undefined,
      ...extra,
    }),
    [aplicados]
  );

  const cargar = useCallback(() => {
    setCargando(true);
    client
      .get('/auditoria', { params: parametros({ page, pageSize: PAGE_SIZE }) })
      .then((res) => {
        setDatos(res.data);
        setError('');
        setLastRefresh(new Date());
      })
      .catch((err) => setError(err.response?.data?.error || 'No se pudo consultar la bitácora.'))
      .finally(() => setCargando(false));
  }, [parametros, page]);

  useEffect(cargar, [cargar]);

  function toggleAccion(accion) {
    setFiltros((f) => ({
      ...f,
      acciones: f.acciones.includes(accion) ? f.acciones.filter((a) => a !== accion) : [...f.acciones, accion],
    }));
  }

  function handleFiltrar(e) {
    e.preventDefault();
    setPage(1);
    setAplicados(filtros);
  }

  async function verificar() {
    setVerificacion({ cargando: true });
    try {
      const { data } = await client.get('/auditoria/verificar');
      setVerificacion(data);
      flash(data.integra ? `Cadena íntegra: ${data.eventos} evento(s) verificados.` : `Cadena ROTA en el evento #${data.rotoEn ?? 'final'}.`);
    } catch (err) {
      setVerificacion(null);
      flash(err.response?.data?.error || 'No se pudo verificar la bitácora.');
    }
  }

  async function exportCsv() {
    try {
      const { data } = await client.get('/auditoria', { params: parametros({ pageSize: 'todos' }) });
      downloadCsv('bitacora-auditoria-dif.csv', [
        ['Evento', 'Fecha', 'Usuario', 'Correo', 'Rol', 'IP', 'Tabla', 'Registro', 'Referencia', 'Acción', 'Campos modificados', 'Hash SHA-256'],
        ...data.filas.map((e) => [
          e.id,
          fechaHora(e.fecha),
          e.usuario_nombre,
          e.usuario_email,
          ROLES[e.usuario_rol] || e.usuario_rol,
          e.ip,
          e.tabla_afectada,
          e.registro_id,
          referencia(e),
          e.accion,
          Object.keys(e.detalles?.cambios || {}).join(' | '),
          e.hash,
        ]),
      ]);
      flash(`Exportación CSV generada: ${data.filas.length} evento(s).`);
    } catch (err) {
      flash(err.response?.data?.error || 'No se pudo exportar la bitácora.');
    }
  }

  const totales = datos.totales || {};
  const totalEventos = Object.values(totales).reduce((s, n) => s + n, 0);
  const totalPages = Math.max(1, Math.ceil(datos.total / PAGE_SIZE));
  const pct = (n) => (totalEventos ? `${Math.round((n / totalEventos) * 100)}% del total` : 'Sin eventos');

  return (
    <AppLayout>
      {notice && (
        <div role="status" className="fixed right-6 top-20 z-[60] rounded bg-on-surface px-4 py-2.5 text-sm font-medium text-pure-white shadow-lg">
          {notice}
        </div>
      )}

      <div className="flex w-full flex-col gap-space-lg">
        {/* Encabezado */}
        <div className="flex flex-col gap-space-md lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-space-xs">
            <div className="flex items-center gap-space-xs">
              <span className="rounded bg-primary-fixed/60 px-space-xs py-0.5 font-data-mono-sm text-data-mono-sm uppercase tracking-widest text-primary">
                tbl_auditoria
              </span>
              <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">/ cadena SHA-256</span>
            </div>
            <h1 className="font-headline-lg text-headline-lg tracking-tight text-primary">
              Registro de Auditoría Forense y Bitácora de Seguridad
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant">
              Altas, ediciones, bajas y cargas del padrón, registradas automáticamente por el sistema.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-space-sm self-start lg:self-auto">
            <div
              className={`flex items-center gap-space-xs rounded px-space-md py-space-xs shadow-sm ${
                verificacion && !verificacion.cargando
                  ? verificacion.integra
                    ? 'bg-status-success/15 text-status-success'
                    : 'bg-status-danger/15 text-status-danger'
                  : 'bg-surface-container-highest text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                {verificacion && !verificacion.cargando ? (verificacion.integra ? 'verified' : 'gpp_bad') : 'lock_clock'}
              </span>
              <span className="font-data-mono-sm text-data-mono-sm">
                {verificacion?.cargando
                  ? 'VERIFICANDO…'
                  : verificacion
                    ? verificacion.integra
                      ? `ÍNTEGRA · ${verificacion.eventos} EVENTOS`
                      : 'CADENA ROTA'
                    : 'BITÁCORA: ACTIVA'}
              </span>
            </div>
            <button
              type="button"
              onClick={verificar}
              disabled={verificacion?.cargando}
              className="flex items-center gap-space-xs rounded bg-primary px-space-md py-space-sm font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[18px]">fact_check</span>
              <span>Verificar integridad</span>
            </button>
          </div>
        </div>

        {verificacion && !verificacion.cargando && !verificacion.integra && (
          <div role="alert" className="rounded-xl bg-status-danger/10 p-space-md font-body-md text-body-md text-status-danger">
            {verificacion.motivo} {verificacion.rotoEn ? `Primer evento afectado: #${verificacion.rotoEn}.` : ''}
          </div>
        )}

        {/* Aviso de privilegios */}
        <div className="flex flex-col items-start justify-between gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm md:flex-row md:items-center">
          <div className="flex items-start gap-space-md">
            <div className="flex items-center justify-center rounded-lg bg-status-danger/10 p-space-sm text-status-danger">
              <span className="material-symbols-outlined text-[24px]">verified_user</span>
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-space-xs">
                <span className="font-label-md text-label-md uppercase text-status-danger">Aviso de Privilegios Elevados</span>
                <span className="rounded bg-status-danger/10 px-1.5 py-0.5 font-data-mono-sm text-[11px] text-status-danger">
                  SOLO LECTURA
                </span>
              </div>
              <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
                Acceso exclusivo para Administradores. Los eventos no se pueden editar ni borrar; la CURP y los datos del
                tutor nunca se copian en claro a la bitácora.
              </p>
            </div>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Eventos Totales" value={totalEventos.toLocaleString('es-MX')} icon="database" iconColor="text-warm-sand" foot="Registrados en la bitácora" footColor="text-status-success" footIcon="check_circle" valueColor="text-primary" />
          <KpiCard label="Ediciones" value={(totales.EDICION || 0).toLocaleString('es-MX')} icon="sync" iconColor="text-warm-sand" foot={pct(totales.EDICION || 0)} footColor="text-on-surface-variant" valueColor="text-on-surface" />
          <KpiCard label="Altas y Reactivaciones" value={((totales.ALTA || 0) + (totales.REACTIVACION || 0)).toLocaleString('es-MX')} icon="add_circle" iconColor="text-status-success" foot={`${totales.CARGA || 0} carga(s) del padrón`} footColor="text-status-success" valueColor="text-status-success" />
          <KpiCard label="Bajas y Retiros" value={((totales.BAJA || 0) + (totales.ELIMINACION || 0)).toLocaleString('es-MX')} icon="delete_forever" iconColor="text-secondary" foot="Bajas lógicas: el dato se conserva" footColor="text-status-warning" footIcon="info" valueColor="text-secondary" />
        </div>

        {/* Filtros */}
        <form onSubmit={handleFiltrar} className="flex flex-col gap-space-md rounded-xl bg-surface-container-lowest p-space-lg shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-space-xs">
              <span className="material-symbols-outlined text-[20px] text-primary">tune</span>
              <span className="font-label-md text-label-md uppercase text-on-surface">Parámetros de Filtrado</span>
            </div>
            <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
              Actualizado: {lastRefresh.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
          <div className="grid grid-cols-1 items-end gap-space-md md:grid-cols-12">
            <div className="flex flex-col gap-space-xs md:col-span-3">
              <label htmlFor="usuarioFiltro" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Usuario Responsable
              </label>
              <select
                id="usuarioFiltro"
                value={filtros.usuario}
                onChange={(e) => setFiltros((f) => ({ ...f, usuario: e.target.value }))}
                className="h-[42px] w-full rounded bg-surface-container-low px-space-sm font-body-md text-body-md text-on-surface focus:outline-none"
              >
                <option value="">Todos los usuarios</option>
                {datos.usuarios.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre} ({ROLES[u.rol] || u.rol})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-space-xs md:col-span-2">
              <label htmlFor="tablaFiltro" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Tabla
              </label>
              <select
                id="tablaFiltro"
                value={filtros.tabla}
                onChange={(e) => setFiltros((f) => ({ ...f, tabla: e.target.value }))}
                className="h-[42px] w-full rounded bg-surface-container-low px-space-sm font-body-md text-body-md text-on-surface focus:outline-none"
              >
                <option value="">Todas</option>
                {Object.entries(TABLAS).map(([clave, etiqueta]) => (
                  <option key={clave} value={clave}>
                    {etiqueta}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-space-xs md:col-span-2">
              <label htmlFor="desde" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Desde
              </label>
              <input
                id="desde"
                type="date"
                value={filtros.desde}
                onChange={(e) => setFiltros((f) => ({ ...f, desde: e.target.value }))}
                className="h-[42px] w-full rounded bg-surface-container-low px-space-sm font-data-mono-sm text-data-mono-sm text-on-surface focus:outline-none"
              />
            </div>
            <div className="flex flex-col gap-space-xs md:col-span-2">
              <label htmlFor="hasta" className="font-label-sm text-label-sm uppercase text-on-surface-variant">
                Hasta
              </label>
              <input
                id="hasta"
                type="date"
                value={filtros.hasta}
                onChange={(e) => setFiltros((f) => ({ ...f, hasta: e.target.value }))}
                className="h-[42px] w-full rounded bg-surface-container-low px-space-sm font-data-mono-sm text-data-mono-sm text-on-surface focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="submit"
                className="flex h-[42px] w-full items-center justify-center gap-space-xs rounded bg-primary font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark"
              >
                <span className="material-symbols-outlined text-[18px]">manage_search</span>
                <span>Filtrar Bitácora</span>
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-space-xs">
            <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">
              Tipo de Acción {filtros.acciones.length ? '' : '(todas)'}
            </span>
            <div className="flex flex-wrap gap-space-xs">
              {Object.entries(ACCIONES).map(([accion, estilo]) => {
                const active = filtros.acciones.includes(accion);
                return (
                  <button
                    key={accion}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleAccion(accion)}
                    className={`flex items-center gap-1 rounded px-space-sm py-1 font-data-mono-sm text-data-mono-sm transition-colors ${
                      active ? 'bg-surface-container-highest font-semibold text-on-surface shadow-sm' : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${estilo.dot}`} />
                    {estilo.etiqueta}
                  </button>
                );
              })}
            </div>
          </div>
        </form>

        {/* Tabla de eventos */}
        <div className="flex flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-space-sm px-space-lg py-space-md">
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px] text-primary">terminal</span>
              <span className="font-label-md text-label-md uppercase tracking-wide text-on-surface">Transacciones Registradas</span>
            </div>
            <div className="flex items-center gap-space-md">
              <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                Mostrando {datos.filas.length} de {datos.total.toLocaleString('es-MX')} eventos
              </span>
              <button
                type="button"
                onClick={exportCsv}
                disabled={!datos.total}
                className="flex items-center gap-1 font-label-sm text-label-sm uppercase text-warm-sand hover:text-gold-hover disabled:opacity-40"
              >
                <span className="material-symbols-outlined text-[16px]">file_download</span>
                Exportar CSV
              </button>
            </div>
          </div>
          {error && <p className="px-space-lg pb-space-md font-body-md text-body-md text-status-danger">{error}</p>}
          <div className="overflow-x-auto">
            <table className="tabla-tarjetas w-full text-left">
              <thead className="bg-surface-container font-label-sm text-label-sm uppercase text-on-surface-variant">
                <tr>
                  <th className="px-space-md py-space-sm font-data-mono-sm">Evento</th>
                  <th className="px-space-md py-space-sm font-data-mono-sm">Fecha y hora</th>
                  <th className="px-space-md py-space-sm">Usuario</th>
                  <th className="px-space-md py-space-sm">Tabla</th>
                  <th className="px-space-md py-space-sm">Registro Afectado</th>
                  <th className="px-space-md py-space-sm text-center">Acción</th>
                  <th className="px-space-md py-space-sm text-right">Inspección</th>
                </tr>
              </thead>
              <tbody className="font-body-sm text-body-sm text-on-surface">
                {datos.filas.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-space-md py-10 text-center text-on-surface-variant">
                      {cargando ? 'Consultando la bitácora…' : 'No hay eventos con los filtros seleccionados.'}
                    </td>
                  </tr>
                )}
                {datos.filas.map((e) => (
                  <tr key={e.id} className="border-b border-border-subtle/30 transition-colors hover:bg-surface-container-low">
                    <td data-label="Evento" className="px-space-md py-space-md font-data-mono-md text-data-mono-md font-bold text-primary">#{e.id}</td>
                    <td data-label="Fecha y hora" className="whitespace-nowrap px-space-md py-space-md font-data-mono-sm text-data-mono-sm text-on-surface">{fechaHora(e.fecha)}</td>
                    <td data-label="Usuario" className="px-space-md py-space-md">
                      <div className="flex flex-col">
                        <span className="font-label-md text-label-md text-on-surface">{e.usuario_nombre || 'Sistema'}</span>
                        <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">{e.usuario_email || ''}</span>
                      </div>
                    </td>
                    <td data-label="Tabla" className="px-space-md py-space-md font-data-mono-sm text-data-mono-sm font-semibold text-on-surface">{e.tabla_afectada}</td>
                    <td data-label="Registro afectado" className="px-space-md py-space-md">
                      <div className="flex flex-col">
                        <span className="font-medium text-primary">{referencia(e)}</span>
                        <span className="text-xs text-on-surface-variant">{e.registro_id ? `ID_REG: ${e.registro_id}` : 'Varios registros'}</span>
                      </div>
                    </td>
                    <td data-label="Acción" className="px-space-md py-space-md text-center">
                      <span className={`inline-flex items-center justify-center rounded px-2 py-0.5 font-data-mono-sm text-data-mono-sm font-semibold ${ACCIONES[e.accion]?.badge || ''}`}>
                        {ACCIONES[e.accion]?.etiqueta || e.accion}
                      </span>
                    </td>
                    <td data-label="Inspección" className="px-space-md py-space-md text-right">
                      <button
                        type="button"
                        onClick={() => setInspecting(e)}
                        className="inline-flex items-center gap-1 rounded bg-surface-container px-space-sm py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-primary hover:text-on-primary"
                      >
                        <span className="material-symbols-outlined text-[14px]">find_in_page</span>
                        <span>Inspeccionar</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-space-sm bg-surface-container p-space-md">
            <span className="font-body-sm text-body-sm text-on-surface-variant">
              Página {page} de {totalPages}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded bg-surface-container-lowest px-3 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded bg-surface-container-lowest px-3 py-1 font-label-sm text-label-sm text-on-surface transition-colors hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40"
              >
                Siguiente
              </button>
            </div>
          </div>
        </div>
      </div>

      {inspecting && <DiffModal event={inspecting} onClose={() => setInspecting(null)} onNotice={flash} />}
    </AppLayout>
  );
}

function KpiCard({ label, value, icon, iconColor, foot, footIcon, footColor, valueColor }) {
  return (
    <div className="flex flex-col justify-between rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
      <div className="flex items-center justify-between">
        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{label}</span>
        <span className={`material-symbols-outlined text-[20px] ${iconColor}`}>{icon}</span>
      </div>
      <div className="my-space-xs">
        <span className={`font-headline-lg text-headline-lg ${valueColor}`}>{value}</span>
      </div>
      <div className={`flex items-center gap-space-xs font-data-mono-sm text-data-mono-sm ${footColor}`}>
        {footIcon && <span className="material-symbols-outlined text-[14px]">{footIcon}</span>}
        <span>{foot}</span>
      </div>
    </div>
  );
}

// Datos del evento que no son la lista de cambios (origen, ciclo, archivo, totales de carga…).
const DETALLES_VISIBLES = {
  origen: 'Origen',
  operacion: 'Operación',
  caso_id: 'Caso',
  notasEliminadas: 'Notas eliminadas',
  caracteres: 'Caracteres de la nota',
  texto_sha256: 'SHA-256 del texto',
  vinculacion: 'Vinculación con el padrón',
  ciclo_escolar: 'Ciclo escolar',
  categoria: 'Categoría',
  beneficiario_id: 'Beneficiario',
  escuela_cct: 'Plantel (CCT)',
  sha256: 'SHA-256 del archivo',
  archivo: 'Archivo',
  nuevos: 'Nuevos',
  actualizados: 'Actualizados',
  procesadas: 'Procesadas',
  omitidos: 'Filas omitidas',
  omitidas: 'Filas omitidas',
  sinPlantelEnCatalogo: 'Sin plantel en catálogo',
  correccionesOperador: 'Corregidos por el operador',
  estado_beneficiario: 'Estado de registro del alumno',
  tipo: 'Tipo de reporte',
  formato: 'Formato',
  filas: 'Filas del reporte',
  estadosRecalculados: 'Estados de registro recalculados',
};

function DiffModal({ event, onClose, onNotice }) {
  const cerrarRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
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

  const cambios = Object.entries(event.detalles?.cambios || {});
  const extras = Object.entries(DETALLES_VISIBLES)
    .filter(([clave]) => event.detalles?.[clave] !== undefined && event.detalles?.[clave] !== null && event.detalles?.[clave] !== '')
    .map(([clave, etiqueta]) => {
      const v = event.detalles[clave];
      const texto = Array.isArray(v)
        ? v.join(', ') || '—'
        : clave === 'origen'
          ? ORIGENES[v] || v
          : v && typeof v === 'object' && 'despues' in v
            ? `${ETIQUETA_ESTADO[v.antes] || v.antes || '(sin estado)'} → ${ETIQUETA_ESTADO[v.despues] || v.despues}`
            : String(v);
      return [etiqueta, texto];
    });

  async function copiarHash() {
    try {
      await navigator.clipboard.writeText(event.hash);
      onNotice('Hash del evento copiado.');
    } catch {
      onNotice('El navegador no permitió copiar el hash.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="diff-titulo" className="my-auto flex w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-2xl">
        <div className="flex items-center justify-between bg-deep-wine-dark px-space-lg py-space-md text-pure-white">
          <div className="flex items-center gap-space-sm">
            <div className="rounded bg-warm-sand/20 p-1.5 text-warm-sand">
              <span className="material-symbols-outlined text-[22px]">history_edu</span>
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-space-xs">
                <span id="diff-titulo" className="font-headline-sm text-headline-sm text-pure-white">Inspector de Evento</span>
                <span className="font-data-mono-md text-data-mono-md text-warm-sand">#{event.id}</span>
              </div>
              <span className="font-label-sm text-label-sm text-warm-sand/80">
                {ACCIONES[event.accion]?.etiqueta || event.accion} · {referencia(event)}
              </span>
            </div>
          </div>
          <button ref={cerrarRef} type="button" aria-label="Cerrar" onClick={onClose} className="rounded p-1 text-pure-white/80 transition-colors hover:bg-primary-container hover:text-pure-white">
            <span className="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-space-md gap-y-2 bg-surface-container-high px-space-lg py-space-sm text-on-surface">
          <DetailPair label="Usuario" value={event.usuario_email || 'Sistema'} />
          <span className="text-xs text-on-surface-variant">|</span>
          <DetailPair label="Fecha" value={fechaHora(event.fecha)} />
          <span className="text-xs text-on-surface-variant">|</span>
          <DetailPair label="IP" value={event.ip || '—'} />
          <span className="text-xs text-on-surface-variant">|</span>
          <div className="flex items-center gap-1 font-data-mono-sm text-data-mono-sm">
            <span className="text-on-surface-variant">Tabla:</span>
            <span className="rounded bg-warm-sand/30 px-1.5 py-0.5 font-bold text-deep-wine-dark">{event.tabla_afectada}</span>
          </div>
        </div>

        <div className="flex max-h-[60vh] flex-col gap-space-md overflow-y-auto p-space-lg">
          {cambios.length > 0 && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-label-md text-label-md uppercase tracking-wide text-on-surface">Desglose de Campos Afectados</span>
                <span className="rounded bg-status-warning/10 px-2 py-0.5 font-data-mono-sm text-data-mono-sm text-status-warning">
                  {cambios.length} campo(s)
                </span>
              </div>
              <div className="overflow-hidden rounded-lg shadow-sm">
                <table className="w-full text-left font-body-sm text-body-sm">
                  <thead className="bg-surface-container-highest font-label-sm text-label-sm uppercase text-on-surface">
                    <tr>
                      <th className="w-1/3 px-space-md py-space-sm">Campo</th>
                      <th className="w-1/3 bg-error-container/40 px-space-md py-space-sm text-on-error-container">Valor Anterior</th>
                      <th className="w-1/3 bg-status-success/15 px-space-md py-space-sm text-status-success">Valor Nuevo</th>
                    </tr>
                  </thead>
                  <tbody className="font-data-mono-md text-data-mono-md">
                    {cambios.map(([campo, d]) => (
                      <tr key={campo} className="transition-colors hover:bg-surface-container-low">
                        <td className="bg-surface-container-lowest px-space-md py-space-sm font-semibold text-on-surface">
                          <div className="flex items-center gap-space-xs">
                            {d.protegido && <span className="material-symbols-outlined text-[16px] text-warm-sand" title={d.textoLibre ? 'Texto libre: en la bitácora solo queda su SHA-256' : 'Dato cifrado: no se guarda en claro en la bitácora'}>lock</span>}
                            <span>{ETIQUETA_CAMPO[campo] || campo}</span>
                          </div>
                        </td>
                        <td className="bg-error-container/30 px-space-md py-space-sm font-medium text-status-danger">{valorCampo(campo, d.antes) ?? '(vacío)'}</td>
                        <td className="bg-status-success/10 px-space-md py-space-sm font-medium text-status-success">{valorCampo(campo, d.despues) ?? '(vacío)'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {extras.length > 0 && (
            <dl className="grid grid-cols-1 gap-x-space-md gap-y-1 rounded-lg bg-surface-container p-space-md font-body-sm text-body-sm sm:grid-cols-2">
              {extras.map(([etiqueta, valor]) => (
                <div key={etiqueta} className="flex flex-col">
                  <dt className="font-label-sm text-label-sm uppercase text-on-surface-variant">{etiqueta}</dt>
                  <dd className="break-all font-data-mono-sm text-data-mono-sm text-on-surface">{valor}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-col gap-1 rounded-lg bg-surface-container p-space-md font-data-mono-sm text-data-mono-sm">
            <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Encadenamiento SHA-256</span>
            <span className="break-all text-on-surface-variant">Anterior: {event.hash_anterior}</span>
            <span className="break-all font-semibold text-status-success">Este evento: {event.hash}</span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-end gap-space-sm bg-surface-container-highest px-space-lg py-space-md sm:flex-row">
          <button
            type="button"
            onClick={copiarHash}
            className="flex items-center gap-1 rounded bg-surface-container-lowest px-space-md py-space-sm font-label-md text-label-md text-on-surface shadow-sm transition-colors hover:bg-surface-container"
          >
            <span className="material-symbols-outlined text-[18px]">content_copy</span>
            <span>Copiar hash</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-primary px-space-md py-space-sm font-label-md text-label-md text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark"
          >
            Cerrar Inspector
          </button>
        </div>
      </div>
    </div>
  );
}

function DetailPair({ label, value }) {
  return (
    <div className="flex items-center gap-1 font-data-mono-sm text-data-mono-sm">
      <span className="text-on-surface-variant">{label}:</span>
      <span className="font-semibold text-primary">{value}</span>
    </div>
  );
}
