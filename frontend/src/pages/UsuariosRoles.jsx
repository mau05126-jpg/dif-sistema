import { useEffect, useMemo, useState } from 'react';
import client from '../api/client.js';
import AppLayout, { initialsOf } from '../components/AppLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const PAGE_SIZE = 6;

const ROLES = {
  admin: { label: 'Administrador', badge: 'bg-primary text-pure-white', avatarBg: 'bg-primary-container', dot: 'bg-primary' },
  operador: { label: 'Operador', badge: 'bg-secondary text-pure-white', avatarBg: 'bg-secondary', dot: 'bg-secondary' },
  consultor: { label: 'Consultor', badge: 'bg-warm-sand text-on-surface', avatarBg: 'bg-warm-sand', dot: 'bg-warm-sand' },
};
// Un rol desconocido (p. ej. el legado 'trabajador_social') se trata como Consultor,
// igual que hacen requireRole en el backend y canManage en utils/roles.js.
const rolDe = (rol) => ROLES[rol] || ROLES.consultor;

// Permisos reales de cada rol (requireRole en las rutas del backend).
const ROLE_MATRIX = [
  {
    key: 'admin',
    icon: 'lock_open',
    iconLabel: 'Acceso total',
    desc: 'Todo lo del Operador, más la gestión de usuarios y roles, la Auditoría Forense y la carga del padrón del DIFEM.',
  },
  {
    key: 'operador',
    icon: 'edit_note',
    iconLabel: 'Captura y edición',
    desc: 'Alta y edición de beneficiarios y escuelas, registro por PDF con OCR, documentos del expediente y casos. Emite reportes.',
  },
  {
    key: 'consultor',
    icon: 'visibility',
    iconLabel: 'Solo lectura',
    desc: 'Consulta del padrón, expedientes, escuelas, búsqueda avanzada y reportes oficiales, sin capacidad de edición.',
  },
];

const EMPTY_FORM = { nombre: '', cargo: '', email: '', rol: 'operador' };

const folio = (id) => `USR-${String(id).padStart(3, '0')}`;
const fechaHora = (v) => (v ? `${String(v).slice(0, 16).replace('T', ' ')} hrs` : 'Sin accesos registrados');

export default function UsuariosRoles() {
  const { user: yo } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [page, setPage] = useState(1);
  // Formulario: null = cerrado, 'nuevo' = alta, objeto usuario = edición.
  const [formUsuario, setFormUsuario] = useState(null);
  // Contraseña temporal recién generada (alta o restablecimiento): se muestra una sola vez.
  const [credencial, setCredencial] = useState(null);
  const [ocupado, setOcupado] = useState(null); // id del usuario con una acción en curso
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    client
      .get('/usuarios')
      .then((r) => setUsers(r.data))
      .catch((err) => setLoadError(err.response?.data?.error || 'No se pudo cargar el padrón de usuarios.'))
      .finally(() => setLoading(false));
  }, []);

  function flash(message, type = 'info') {
    setNotice({ message, type });
    setTimeout(() => setNotice(null), 3200);
  }

  function reemplazar(usuario) {
    setUsers((prev) => [usuario, ...prev.filter((u) => u.id !== usuario.id)].sort((a, b) => b.activo - a.activo || a.nombre.localeCompare(b.nombre, 'es')));
  }

  const roleCounts = useMemo(
    () => ({
      all: users.length,
      admin: users.filter((u) => u.rol === 'admin').length,
      operador: users.filter((u) => u.rol === 'operador').length,
      consultor: users.filter((u) => !['admin', 'operador'].includes(u.rol)).length,
    }),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const matchesQuery = !q || `${u.nombre} ${u.cargo || ''} ${u.email} ${folio(u.id)}`.toLowerCase().includes(q);
      const rolEfectivo = ROLES[u.rol] ? u.rol : 'consultor';
      const matchesRole = roleFilter === 'all' || rolEfectivo === roleFilter;
      return matchesQuery && matchesRole;
    });
  }, [users, search, roleFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const pageRows = filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const activos = users.filter((u) => u.activo).length;
  const temporales = users.filter((u) => u.activo && u.debe_cambiar_password).length;

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function changePage(delta) {
    setPage((p) => Math.min(totalPages, Math.max(1, p + delta)));
  }

  async function toggleActivo(u) {
    const desactivar = u.activo;
    if (
      desactivar &&
      !window.confirm(`¿Suspender la cuenta de ${u.nombre}? Sus sesiones abiertas se cerrarán y no podrá entrar hasta que se reactive.`)
    ) {
      return;
    }
    setOcupado(u.id);
    try {
      const { data } = await client.patch(`/usuarios/${u.id}/estado`, { activo: !desactivar });
      reemplazar(data);
      flash(desactivar ? `${u.nombre} fue suspendido.` : `${u.nombre} fue reactivado.`, 'success');
    } catch (err) {
      flash(err.response?.data?.error || 'No se pudo cambiar el estado de la cuenta.', 'error');
    } finally {
      setOcupado(null);
    }
  }

  async function restablecer(u) {
    if (!window.confirm(`¿Restablecer la contraseña de ${u.nombre}? Se generará una contraseña temporal y se cerrarán sus sesiones abiertas.`)) {
      return;
    }
    setOcupado(u.id);
    try {
      const { data } = await client.post(`/usuarios/${u.id}/restablecer-password`);
      reemplazar(data.usuario);
      setCredencial({ usuario: data.usuario, password: data.passwordTemporal, motivo: 'restablecimiento' });
    } catch (err) {
      flash(err.response?.data?.error || 'No se pudo restablecer la contraseña.', 'error');
    } finally {
      setOcupado(null);
    }
  }

  function handleSaved({ usuario, passwordTemporal }, esAlta) {
    reemplazar(usuario);
    setFormUsuario(null);
    if (esAlta) setCredencial({ usuario, password: passwordTemporal, motivo: 'alta' });
    else flash(`Datos de ${usuario.nombre} actualizados.`, 'success');
  }

  return (
    <AppLayout>
      {notice && (
        <div
          role="status"
          className={`fixed right-6 top-20 z-[60] rounded px-4 py-2.5 text-sm font-medium text-pure-white shadow-lg ${
            notice.type === 'error' ? 'bg-status-danger' : notice.type === 'success' ? 'bg-status-success' : 'bg-on-surface'
          }`}
        >
          {notice.message}
        </div>
      )}

      <div className="flex w-full flex-col gap-space-lg">
        {/* Encabezado */}
        <header className="flex flex-col gap-space-md rounded-xl bg-surface-container-lowest p-space-lg shadow-sm md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-space-xs">
            <div className="flex items-center gap-space-xs text-secondary">
              <span className="material-symbols-outlined text-[20px]">admin_panel_settings</span>
              <span className="font-label-sm text-label-sm uppercase tracking-wider">Módulo de Seguridad Gubernamental</span>
            </div>
            <h1 className="font-headline-lg text-headline-lg text-on-surface">
              Gestión de Usuarios y Control de Acceso (RBAC)
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant">
              Administración centralizada de identidades, permisos y credenciales del personal DIF.
            </p>
          </div>
          <div className="flex items-center gap-space-md self-start rounded-lg bg-surface-container-low px-space-md py-space-sm md:self-auto">
            <div className="flex flex-col items-start">
              <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">Ecosistema RBAC</span>
              <span className="font-data-mono-md text-data-mono-md font-bold text-primary">3 Roles Configurados</span>
            </div>
            <div className="h-8 w-px bg-border-subtle" />
            <div className="flex -space-x-2 overflow-hidden">
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-pure-white ring-2 ring-pure-white">AD</div>
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-[11px] font-bold text-pure-white ring-2 ring-pure-white">OP</div>
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-warm-sand text-[11px] font-bold text-on-surface ring-2 ring-pure-white">CS</div>
            </div>
          </div>
        </header>

        {/* Métricas */}
        <div className="grid grid-cols-1 gap-space-md md:grid-cols-4">
          <MetricCard label="Total Personal Activo" icon="how_to_reg" iconColor="text-status-success" value={activos} sub={`de ${users.length} registrados`} subColor="text-status-success" />
          <MetricCard label="Roles Activos" icon="badge" iconColor="text-primary" value={3} sub={`Admin (${roleCounts.admin}), Operador (${roleCounts.operador}), Consultor (${roleCounts.consultor})`} subColor="text-on-surface-variant" />
          <MetricCard label="Personal Inactivo" icon="person_off" iconColor="text-status-warning" value={users.length - activos} sub="Cuentas suspendidas" subColor="text-status-warning" />
          <MetricCard label="Contraseña Temporal" icon="key" iconColor="text-warm-sand" value={temporales} sub="Deben definir su contraseña al entrar" subColor="text-on-surface-variant" />
        </div>

        {/* Barra operativa */}
        <div className="flex flex-col gap-space-md rounded-xl bg-surface-container-lowest p-space-md shadow-sm lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-space-md sm:flex-nowrap">
            <div className="relative w-full max-w-lg">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">search</span>
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Buscar por nombre, cargo, correo o ID..."
                aria-label="Buscar usuarios"
                className="w-full rounded-lg bg-surface-container-low py-2.5 pl-10 pr-space-md font-body-md text-body-md text-on-surface shadow-inner outline-none transition-all placeholder:text-on-surface-variant/60 focus:bg-pure-white focus:ring-2 focus:ring-primary"
              />
            </div>
            <div className="flex flex-wrap items-center gap-space-xs py-1">
              {['all', 'admin', 'operador', 'consultor'].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRoleFilter(r);
                    setPage(1);
                  }}
                  aria-pressed={roleFilter === r}
                  className={`whitespace-nowrap rounded px-space-sm py-1.5 font-label-sm text-label-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container ${
                    roleFilter === r
                      ? 'bg-primary-container text-pure-white shadow-sm'
                      : 'bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
                  }`}
                >
                  {r === 'all' ? `Todos (${roleCounts.all})` : `${ROLES[r].label} (${roleCounts[r]})`}
                </button>
              ))}
            </div>
          </div>
          <div className="flex w-full flex-col items-stretch justify-between gap-space-sm sm:flex-row sm:items-center sm:gap-space-md lg:w-auto lg:justify-end">
            <div className="flex items-center gap-space-xs text-on-surface-variant">
              <span className="material-symbols-outlined text-[18px]">verified_user</span>
              <span className="font-label-sm text-label-sm">
                {users.length} Cuentas • 3 Roles Configurados
              </span>
            </div>
            <button
              type="button"
              onClick={() => setFormUsuario('nuevo')}
              className="flex items-center justify-center gap-space-xs whitespace-nowrap rounded-lg bg-primary-container px-space-md py-2.5 font-label-md text-label-md text-pure-white shadow-md transition-all duration-200 hover:bg-deep-wine-dark hover:shadow-lg active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
            >
              <span className="material-symbols-outlined text-[20px]">person_add</span>
              <span>+ Nuevo Usuario</span>
            </button>
          </div>
        </div>

        {/* Padrón de usuarios */}
        <div className="flex flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-sm">
          <div className="overflow-x-auto">
            <table className="tabla-tarjetas w-full border-collapse text-left">
              <thead>
                <tr className="whitespace-nowrap bg-surface-container-low font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                  <th className="px-space-md py-space-md">ID Usuario</th>
                  <th className="px-space-md py-space-md">Funcionario &amp; Cargo</th>
                  <th className="px-space-md py-space-md">Correo Institucional</th>
                  <th className="px-space-md py-space-md">Rol Asignado</th>
                  <th className="px-space-md py-space-md">Estado</th>
                  <th className="px-space-md py-space-md">Último Acceso</th>
                  <th className="px-space-md py-space-md text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle font-body-sm text-body-sm text-on-surface">
                {loading && (
                  <tr>
                    <td colSpan={7} className="px-space-md py-10 text-center text-on-surface-variant">
                      Cargando usuarios…
                    </td>
                  </tr>
                )}
                {loadError && (
                  <tr>
                    <td colSpan={7} className="px-space-md py-10 text-center text-status-danger">
                      {loadError}
                    </td>
                  </tr>
                )}
                {!loading && !loadError && pageRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-space-md py-10 text-center text-on-surface-variant">
                      No se encontraron usuarios con los filtros seleccionados.
                    </td>
                  </tr>
                )}
                {pageRows.map((u) => {
                  const esYo = u.id === yo?.id;
                  const r = rolDe(u.rol);
                  return (
                    <tr key={u.id} className={`transition-colors hover:bg-surface-container-lowest/60 ${!u.activo ? 'bg-surface-container-low/40' : ''}`}>
                      <td data-label="ID" className="px-space-md py-space-md">
                        <span className="whitespace-nowrap rounded bg-surface-container-highest px-space-xs py-1 font-data-mono-md text-data-mono-md font-semibold text-on-surface">
                          {folio(u.id)}
                        </span>
                      </td>
                      <td data-label="Funcionario y cargo" className="px-space-md py-space-md">
                        <div className={`flex items-center gap-space-sm ${!u.activo ? 'opacity-80' : ''}`}>
                          <div className={`flex h-9 w-9 items-center justify-center rounded-full font-label-md text-pure-white ${r.avatarBg}`}>
                            {initialsOf(u.nombre)}
                          </div>
                          <div className="flex flex-col">
                            <span className="font-label-md text-label-md text-on-surface">
                              {u.nombre}
                              {esYo && <span className="ml-1 font-label-sm text-label-sm text-on-surface-variant">(usted)</span>}
                            </span>
                            <span className="font-body-sm text-body-sm text-on-surface-variant">{u.cargo || 'Sin cargo registrado'}</span>
                          </div>
                        </div>
                      </td>
                      <td data-label="Correo" className="px-space-md py-space-md font-data-mono-sm text-data-mono-sm text-on-surface">{u.email}</td>
                      <td data-label="Rol" className="px-space-md py-space-md">
                        <span className={`inline-flex items-center rounded px-space-sm py-1 font-label-sm text-label-sm shadow-sm ${r.badge}`}>
                          {r.label}
                        </span>
                      </td>
                      <td data-label="Estado" className="px-space-md py-space-md">
                        <div className="flex flex-col items-start gap-1">
                          {u.activo ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-container-low px-space-sm py-0.5 font-label-sm text-label-sm text-status-success">
                              <span className="relative flex h-2 w-2">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-success opacity-75" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-status-success" />
                              </span>
                              Activo
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-container-high px-space-sm py-0.5 font-label-sm text-label-sm text-on-surface-variant">
                              <span className="h-2 w-2 rounded-full bg-outline" />
                              Inactivo
                            </span>
                          )}
                          {u.debe_cambiar_password && (
                            <span className="inline-flex items-center gap-1 font-label-sm text-[11px] text-status-warning">
                              <span className="material-symbols-outlined text-[14px]">key</span>
                              Contraseña temporal
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Último acceso" className="whitespace-nowrap px-space-md py-space-md font-data-mono-sm text-data-mono-sm text-on-surface-variant">{fechaHora(u.ultimo_acceso)}</td>
                      <td data-label="Acciones" className="px-space-md py-space-md text-right">
                        <div className="inline-flex items-center gap-1">
                          <AccionBoton icon="edit" title="Editar Perfil" hover="hover:text-primary" disabled={ocupado === u.id} onClick={() => setFormUsuario(u)} />
                          <AccionBoton
                            icon="lock_reset"
                            title={esYo ? 'Use "Cambiar contraseña" (icono de llave) para su propia cuenta' : 'Restablecer Contraseña'}
                            hover="hover:text-status-warning"
                            disabled={esYo || ocupado === u.id}
                            onClick={() => restablecer(u)}
                          />
                          {u.activo ? (
                            <AccionBoton
                              icon="person_off"
                              title={esYo ? 'No puede suspender su propia cuenta' : 'Suspender Usuario'}
                              hover="hover:text-status-danger"
                              disabled={esYo || ocupado === u.id}
                              onClick={() => toggleActivo(u)}
                            />
                          ) : (
                            <AccionBoton icon="how_to_reg" title="Reactivar Usuario" hover="hover:text-status-success" disabled={ocupado === u.id} onClick={() => toggleActivo(u)} />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col items-center justify-between gap-space-sm bg-surface-container-low px-space-md py-space-sm sm:flex-row">
            <div className="flex items-center gap-space-xs font-label-sm text-label-sm text-on-surface-variant">
              <span className="material-symbols-outlined text-[16px]">verified</span>
              <span>Las cuentas no se eliminan: se suspenden. Cada cambio queda en la Auditoría Forense.</span>
            </div>
            <div className="flex items-center gap-space-sm">
              <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                Mostrando {filteredUsers.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1} - {Math.min(page * PAGE_SIZE, filteredUsers.length)} de {filteredUsers.length}
              </span>
              <div className="ml-space-sm flex items-center gap-1">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => changePage(-1)}
                  aria-label="Página anterior"
                  className="rounded bg-pure-white p-1 text-on-surface-variant shadow-sm transition-colors hover:text-on-surface disabled:opacity-40"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => changePage(1)}
                  aria-label="Página siguiente"
                  className="rounded bg-pure-white p-1 text-on-surface-variant shadow-sm transition-colors hover:text-on-surface disabled:opacity-40"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_right</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Matriz de roles */}
        <div className="grid grid-cols-1 gap-space-md md:grid-cols-3">
          {ROLE_MATRIX.map((r) => (
            <div key={r.key} className="flex flex-col rounded-xl bg-surface-container-lowest p-space-md shadow-sm transition-shadow duration-200 hover:shadow-md">
              <div className="mb-space-xs flex items-center gap-space-sm">
                <span className={`h-3 w-3 rounded-full ${ROLES[r.key].dot}`} />
                <h2 className="font-headline-sm text-headline-sm text-on-surface">{ROLES[r.key].label}</h2>
              </div>
              <p className="font-body-sm text-body-sm text-on-surface-variant">{r.desc}</p>
              <div className="mt-space-sm flex items-center gap-space-xs font-label-sm text-label-sm text-on-surface-variant">
                <span className="material-symbols-outlined text-[16px]">{r.icon}</span>
                <span>{r.iconLabel}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {formUsuario && (
        <UserModal
          usuario={formUsuario === 'nuevo' ? null : formUsuario}
          esYo={formUsuario !== 'nuevo' && formUsuario.id === yo?.id}
          onClose={() => setFormUsuario(null)}
          onSaved={handleSaved}
        />
      )}
      {credencial && <CredencialModal {...credencial} onClose={() => setCredencial(null)} />}
    </AppLayout>
  );
}

function AccionBoton({ icon, title, hover, disabled, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`rounded p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container ${hover} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-on-surface-variant`}
    >
      <span className="material-symbols-outlined text-[18px]">{icon}</span>
    </button>
  );
}

function MetricCard({ label, icon, iconColor, value, sub, subColor }) {
  return (
    <div className="flex flex-col rounded-xl bg-surface-container-lowest p-space-md shadow-sm transition-shadow duration-200 hover:shadow-md">
      <div className="flex items-center justify-between">
        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{label}</span>
        <span className={`material-symbols-outlined text-[20px] ${iconColor}`}>{icon}</span>
      </div>
      <div className="mt-space-xs flex items-baseline gap-space-xs">
        <span className="font-headline-md text-headline-md text-on-surface">{value}</span>
      </div>
      <span className={`mt-space-xs font-body-sm text-body-sm ${subColor}`}>{sub}</span>
    </div>
  );
}

function ModalMarco({ icon, titulo, subtitulo, onClose, bloqueado, children }) {
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape' && !bloqueado) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, bloqueado]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && !bloqueado && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="usuario-modal-titulo" className="my-auto flex w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-pure-white shadow-xl">
        <div className="flex items-center justify-between bg-primary-container px-space-lg py-space-md text-pure-white shadow-md">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">{icon}</span>
            <div className="flex flex-col">
              <h2 id="usuario-modal-titulo" className="font-headline-sm text-headline-sm text-pure-white">
                {titulo}
              </h2>
              <span className="font-label-sm text-label-sm text-warm-sand">{subtitulo}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={bloqueado}
            aria-label="Cerrar"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-deep-wine-dark/40 text-pure-white transition-colors hover:bg-deep-wine-dark"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// Alta (usuario = null → POST /api/usuarios) o edición (PUT /api/usuarios/:id).
function UserModal({ usuario, esYo, onClose, onSaved }) {
  const esAlta = !usuario;
  const [form, setForm] = useState(() =>
    esAlta ? EMPTY_FORM : { nombre: usuario.nombre, cargo: usuario.cargo || '', email: usuario.email, rol: ROLES[usuario.rol] ? usuario.rol : 'consultor' }
  );
  const [guardando, setGuardando] = useState(false);
  const [errores, setErrores] = useState([]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (guardando) return;
    setGuardando(true);
    setErrores([]);
    try {
      // En la edición de la propia cuenta no se envía el rol (el servidor no permite quitárselo).
      const cuerpo = esYo ? { nombre: form.nombre, cargo: form.cargo, email: form.email } : form;
      const { data } = esAlta ? await client.post('/usuarios', cuerpo) : await client.put(`/usuarios/${usuario.id}`, cuerpo);
      onSaved(esAlta ? data : { usuario: data }, esAlta);
    } catch (err) {
      const d = err.response?.data;
      setErrores(d?.errores?.length ? d.errores.map((m) => m.replace(/^\w+: /, '')) : [d?.error || 'No se pudo guardar la cuenta. Intente de nuevo.']);
      setGuardando(false);
    }
  }

  const campo =
    'w-full rounded-lg bg-surface-container-low py-2.5 pl-10 pr-space-md font-body-md text-body-md text-on-surface outline-none transition-all placeholder:text-on-surface-variant/50 focus:bg-pure-white focus:ring-2 focus:ring-primary';

  return (
    <ModalMarco
      icon={esAlta ? 'person_add' : 'manage_accounts'}
      titulo={esAlta ? 'Alta de Nuevo Usuario' : `Editar Perfil ${folio(usuario.id)}`}
      subtitulo="Registro en Sistema de Control DIF Municipal"
      onClose={onClose}
      bloqueado={guardando}
    >
      <form onSubmit={handleSubmit} className="flex max-h-[70vh] flex-col gap-space-md overflow-y-auto p-space-lg">
        <div className="flex flex-col gap-space-xs">
          <label htmlFor="input-nombre" className="flex items-center gap-1 font-label-md text-label-md text-on-surface">
            <span>Nombre Completo y Apellidos</span>
            <span className="text-status-danger">*</span>
          </label>
          <div className="relative">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">badge</span>
            <input id="input-nombre" type="text" required maxLength={255} value={form.nombre} onChange={(e) => set('nombre', e.target.value)} placeholder="Ej. Lic. Gabriel Morales Huerta" className={campo} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-space-md sm:grid-cols-2">
          <div className="flex flex-col gap-space-xs">
            <label htmlFor="input-cargo" className="font-label-md text-label-md text-on-surface">
              Cargo
            </label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">work</span>
              <input id="input-cargo" type="text" maxLength={150} value={form.cargo} onChange={(e) => set('cargo', e.target.value)} placeholder="Ej. Enlace de Nutrición Escolar" className={campo} />
            </div>
          </div>
          <div className="flex flex-col gap-space-xs">
            <label htmlFor="input-correo" className="flex items-center gap-1 font-label-md text-label-md text-on-surface">
              <span>Correo Institucional</span>
              <span className="text-status-danger">*</span>
            </label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">alternate_email</span>
              <input
                id="input-correo"
                type="email"
                required
                maxLength={255}
                value={form.email}
                onChange={(e) => set('email', e.target.value.trim())}
                placeholder="nombre.apellido@dif.gob.mx"
                className={`${campo} font-data-mono-md text-data-mono-md`}
              />
            </div>
          </div>
        </div>

        <fieldset className="flex flex-col gap-space-xs">
          <legend className="mb-space-xs flex w-full items-center justify-between font-label-md text-label-md text-on-surface">
            <span>
              Rol y Permisos Operativos <span className="text-status-danger">*</span>
            </span>
            <span className="font-label-sm text-label-sm text-on-surface-variant">Esquema RBAC</span>
          </legend>
          {esYo && (
            <span className="font-body-sm text-body-sm text-on-surface-variant">No puede cambiar el rol de su propia cuenta.</span>
          )}
          <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-3">
            {ROLE_MATRIX.map(({ key, iconLabel }) => (
              <label
                key={key}
                className={`relative flex flex-col rounded-lg p-space-sm transition-all ${esYo ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${
                  form.rol === key ? 'bg-primary-fixed/40' : 'bg-surface-container-low hover:bg-surface-container'
                }`}
              >
                <input type="radio" name="user_role" value={key} checked={form.rol === key} disabled={esYo} onChange={() => set('rol', key)} className="sr-only" />
                <div className="mb-1 flex items-center justify-between">
                  <span className={`inline-flex rounded px-space-xs py-0.5 font-label-sm text-label-sm ${ROLES[key].badge}`}>{ROLES[key].label}</span>
                  {form.rol === key && <span className="material-symbols-outlined text-[18px] text-primary">check_circle</span>}
                </div>
                <span className="font-body-sm text-body-sm text-on-surface-variant">{iconLabel}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {esAlta ? (
          <div className="flex items-start gap-space-sm rounded-lg bg-surface-container-low p-space-sm font-body-sm text-body-sm text-on-surface-variant">
            <span className="material-symbols-outlined text-[20px] text-warm-sand">key</span>
            <span>
              Al guardar, el sistema genera una contraseña temporal segura que verá una sola vez. El funcionario deberá
              reemplazarla en su primer inicio de sesión.
            </span>
          </div>
        ) : (
          !esYo &&
          form.rol !== usuario.rol && (
            <div className="flex items-start gap-space-sm rounded-lg bg-surface-container-low p-space-sm font-body-sm text-body-sm text-status-warning">
              <span className="material-symbols-outlined text-[20px]">info</span>
              <span>Al cambiar el rol se cerrarán las sesiones abiertas de esta cuenta.</span>
            </div>
          )
        )}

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

        <div className="mt-space-xs flex items-center justify-end gap-space-md pt-space-md">
          <button
            type="button"
            onClick={onClose}
            disabled={guardando}
            className="rounded-lg bg-surface-container-high px-space-lg py-2.5 font-label-md text-label-md text-on-surface-variant transition-colors hover:bg-surface-container-highest hover:text-on-surface"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={guardando}
            className="flex items-center gap-space-xs rounded-lg bg-primary-container px-space-xl py-2.5 font-label-md text-label-md text-pure-white shadow-md transition-all duration-200 hover:bg-deep-wine-dark hover:shadow-lg active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-70"
          >
            <span className="material-symbols-outlined text-[18px]">person_check</span>
            <span>{guardando ? 'Guardando…' : esAlta ? 'Crear Usuario' : 'Guardar Cambios'}</span>
          </button>
        </div>
      </form>
    </ModalMarco>
  );
}

// Contraseña temporal recién generada: solo existe en esta respuesta del servidor
// (en la base queda únicamente su hash bcrypt), así que se muestra una sola vez.
function CredencialModal({ usuario, password, motivo, onClose }) {
  const [copied, setCopied] = useState(false);

  function copyPassword() {
    navigator.clipboard?.writeText(password).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <ModalMarco
      icon="key"
      titulo={motivo === 'alta' ? 'Usuario creado' : 'Contraseña restablecida'}
      subtitulo={`${usuario.nombre} • ${usuario.email}`}
      onClose={onClose}
    >
      <div className="flex flex-col gap-space-md p-space-lg">
        <p className="font-body-md text-body-md text-on-surface">
          Contraseña temporal de <strong>{usuario.nombre}</strong> (rol {rolDe(usuario.rol).label}):
        </p>
        <div className="flex items-center gap-space-sm">
          <div className="relative flex-1">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">key</span>
            <input
              readOnly
              value={password}
              aria-label="Contraseña temporal"
              onFocus={(e) => e.target.select()}
              className="w-full select-all rounded-lg bg-surface-container py-2.5 pl-10 pr-space-md font-data-mono-lg text-data-mono-lg font-bold tracking-widest text-primary outline-none"
            />
          </div>
          <button
            type="button"
            onClick={copyPassword}
            className={`flex items-center gap-space-xs whitespace-nowrap rounded-lg px-space-md py-2.5 font-label-md text-label-md shadow-sm transition-colors ${
              copied ? 'bg-status-success text-pure-white' : 'bg-warm-sand text-on-surface hover:bg-gold-hover hover:text-pure-white'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">content_copy</span>
            <span>{copied ? '¡Copiada!' : 'Copiar Contraseña'}</span>
          </button>
        </div>
        <div className="flex items-start gap-space-sm rounded-lg bg-surface-container-low p-space-sm font-body-sm text-body-sm text-status-warning">
          <span className="material-symbols-outlined text-[20px]">warning</span>
          <span>
            Entréguela al funcionario por un medio seguro. No se volverá a mostrar: si se pierde, restablézcala de nuevo.
            Al entrar, el sistema le pedirá definir su propia contraseña.
          </span>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-primary-container px-space-xl py-2.5 font-label-md text-label-md text-pure-white shadow-md hover:bg-deep-wine-dark"
          >
            Entendido
          </button>
        </div>
      </div>
    </ModalMarco>
  );
}
