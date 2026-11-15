import { useMemo, useState } from 'react';
import AppLayout, { initialsOf } from '../components/AppLayout.jsx';

const PAGE_SIZE = 6;

const ROLES = {
  admin: { label: 'Administrador', badge: 'bg-primary text-pure-white', avatarBg: 'bg-primary-container', dot: 'bg-primary' },
  operador: { label: 'Operador', badge: 'bg-secondary text-pure-white', avatarBg: 'bg-secondary', dot: 'bg-secondary' },
  consultor: { label: 'Consultor', badge: 'bg-warm-sand text-on-surface', avatarBg: 'bg-warm-sand', dot: 'bg-warm-sand' },
};

const ROLE_MATRIX = [
  {
    key: 'admin',
    icon: 'lock_open',
    iconLabel: 'Privilegios Elevados Activos',
    desc: 'Control irrestricto sobre la base de datos, aprobación de despachos a escuelas CCT, auditoría forense y alta de credenciales RBAC.',
  },
  {
    key: 'operador',
    icon: 'local_shipping',
    iconLabel: 'Acceso Operativo en Ruta',
    desc: 'Captura de raciones, cotejo de recepción en campo, escaneo de remisiones de desayuno escolar e ingreso de incidencias.',
  },
  {
    key: 'consultor',
    icon: 'visibility',
    iconLabel: 'Auditoría y Veeduría Externa',
    desc: 'Modo de solo lectura para directores de plantel, contraloría social y visitadores del DIF Estado de México, sin capacidad de edición.',
  },
];

const INITIAL_USERS = [
  { id: 'USR-001', nombre: 'Juan García López', cargo: 'Director General de Programas', correo: 'juan.garcia@dif.gob.mx', rol: 'admin', activo: true, ultimoAcceso: '24/10/2025 10:42 hrs' },
  { id: 'USR-002', nombre: 'María Rodríguez Sánchez', cargo: 'Coordinadora de Almacén y Rutas', correo: 'maria.rodriguez@dif.gob.mx', rol: 'operador', activo: true, ultimoAcceso: '24/10/2025 09:15 hrs' },
  { id: 'USR-003', nombre: 'Lic. Carlos Pineda Moran', cargo: 'Auditor del Órgano Interno de Control', correo: 'carlos.pineda@dif.gob.mx', rol: 'consultor', activo: true, ultimoAcceso: '23/10/2025 17:40 hrs' },
  { id: 'USR-004', nombre: 'Lorena Mendoza Fuentes', cargo: 'Supervisora de Entrega en Comedores', correo: 'lorena.mendoza@dif.gob.mx', rol: 'operador', activo: false, ultimoAcceso: '11/08/2025 14:02 hrs (Baja Temporal)' },
  { id: 'USR-005', nombre: 'Ing. Esteban Solano Rivas', cargo: 'Jefe del Centro de Datos DIF', correo: 'esteban.solano@dif.gob.mx', rol: 'admin', activo: true, ultimoAcceso: '24/10/2025 08:01 hrs' },
  { id: 'USR-006', nombre: 'Mtra. Patricia Nava Islas', cargo: 'Enlace de Nutrición Escolar', correo: 'patricia.nava@dif.gob.mx', rol: 'consultor', activo: true, ultimoAcceso: '22/10/2025 12:18 hrs' },
  { id: 'USR-007', nombre: 'Roberto Cruz Delgado', cargo: 'Chofer Ruta Norte', correo: 'roberto.cruz@dif.gob.mx', rol: 'operador', activo: true, ultimoAcceso: '24/10/2025 07:30 hrs' },
  { id: 'USR-008', nombre: 'Elena Gómez Velázquez', cargo: 'Supervisora Zona 02', correo: 'elena.gomez@dif.gob.mx', rol: 'operador', activo: true, ultimoAcceso: '23/10/2025 11:52 hrs' },
];

const EMPTY_FORM = { correo: '', nombre: '', rol: 'admin', activo: true };

function genTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) suffix += chars[Math.floor(Math.random() * chars.length)];
  return `DIF-2026#${suffix}`;
}

export default function UsuariosRoles() {
  const [users, setUsers] = useState(INITIAL_USERS);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [notice, setNotice] = useState('');

  function flash(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2600);
  }

  const roleCounts = useMemo(
    () => ({
      all: users.length,
      admin: users.filter((u) => u.rol === 'admin').length,
      operador: users.filter((u) => u.rol === 'operador').length,
      consultor: users.filter((u) => u.rol === 'consultor').length,
    }),
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const matchesQuery = !q || `${u.nombre} ${u.cargo} ${u.correo}`.toLowerCase().includes(q);
      const matchesRole = roleFilter === 'all' || u.rol === roleFilter;
      return matchesQuery && matchesRole;
    });
  }, [users, search, roleFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const pageRows = filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const activos = users.filter((u) => u.activo).length;

  function changePage(delta) {
    setPage((p) => Math.min(totalPages, Math.max(1, p + delta)));
  }

  function toggleActivo(id) {
    setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, activo: !u.activo } : u)));
    const target = users.find((u) => u.id === id);
    flash(target?.activo ? `${target.nombre} fue suspendido.` : `${target?.nombre} fue reactivado.`);
  }

  function removeUser(id) {
    const target = users.find((u) => u.id === id);
    if (!window.confirm(`¿Eliminar definitivamente el registro de ${target?.nombre}?`)) return;
    setUsers((prev) => prev.filter((u) => u.id !== id));
    flash('Registro eliminado del padrón de usuarios.');
  }

  function handleCreated(newUser) {
    setUsers((prev) => [newUser, ...prev]);
    setShowModal(false);
    flash(`Usuario ${newUser.nombre} creado con rol ${ROLES[newUser.rol].label}.`);
  }

  return (
    <AppLayout>
      {notice && (
        <div className="fixed right-6 top-20 z-[60] rounded bg-on-surface px-4 py-2.5 text-sm font-medium text-pure-white shadow-lg">
          {notice}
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
          <MetricCard label="Personal Inactivo" icon="person_off" iconColor="text-status-warning" value={users.length - activos} sub="Suspendidos temporalmente" subColor="text-status-warning" />
          <MetricCard label="Padrón de Usuarios" icon="groups" iconColor="text-warm-sand" value={users.length} sub="Cuentas institucionales" subColor="text-on-surface-variant" />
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
                placeholder="Buscar por nombre, cargo o correo (@dif.gob.mx)..."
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
          <div className="flex w-full items-center justify-between gap-space-md lg:w-auto lg:justify-end">
            <div className="flex items-center gap-space-xs text-on-surface-variant">
              <span className="material-symbols-outlined text-[18px]">verified_user</span>
              <span className="whitespace-nowrap font-label-sm text-label-sm">
                {users.length} Cuentas • 3 Roles Configurados
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowModal(true)}
              className="flex items-center gap-space-xs whitespace-nowrap rounded-lg bg-primary-container px-space-md py-2.5 font-label-md text-label-md text-pure-white shadow-md transition-all duration-200 hover:bg-deep-wine-dark hover:shadow-lg active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
            >
              <span className="material-symbols-outlined text-[20px]">person_add</span>
              <span>+ Nuevo Usuario</span>
            </button>
          </div>
        </div>

        {/* Padrón de usuarios */}
        <div className="flex flex-col overflow-hidden rounded-xl bg-surface-container-lowest shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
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
                {pageRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-space-md py-10 text-center text-on-surface-variant">
                      No se encontraron usuarios con los filtros seleccionados.
                    </td>
                  </tr>
                )}
                {pageRows.map((u) => (
                  <tr key={u.id} className={`transition-colors hover:bg-surface-container-lowest/60 ${!u.activo ? 'bg-surface-container-low/40' : ''}`}>
                    <td className="px-space-md py-space-md">
                      <span className="whitespace-nowrap rounded bg-surface-container-highest px-space-xs py-1 font-data-mono-md text-data-mono-md font-semibold text-on-surface">
                        {u.id}
                      </span>
                    </td>
                    <td className="px-space-md py-space-md">
                      <div className={`flex items-center gap-space-sm ${!u.activo ? 'opacity-80' : ''}`}>
                        <div className={`flex h-9 w-9 items-center justify-center rounded-full font-label-md text-pure-white ${ROLES[u.rol].avatarBg}`}>
                          {initialsOf(u.nombre)}
                        </div>
                        <div className="flex flex-col">
                          <span className="font-label-md text-label-md text-on-surface">{u.nombre}</span>
                          <span className="font-body-sm text-body-sm text-on-surface-variant">{u.cargo}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-space-md py-space-md font-data-mono-sm text-data-mono-sm text-on-surface">{u.correo}</td>
                    <td className="px-space-md py-space-md">
                      <span className={`inline-flex items-center rounded px-space-sm py-1 font-label-sm text-label-sm shadow-sm ${ROLES[u.rol].badge}`}>
                        {ROLES[u.rol].label}
                      </span>
                    </td>
                    <td className="px-space-md py-space-md">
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
                    </td>
                    <td className="px-space-md py-space-md font-data-mono-sm text-data-mono-sm text-on-surface-variant">{u.ultimoAcceso}</td>
                    <td className="px-space-md py-space-md text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => flash(`Edición de perfil para ${u.nombre}: módulo en desarrollo`)}
                          title="Editar Perfil"
                          className="rounded p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                        >
                          <span className="material-symbols-outlined text-[18px]">edit</span>
                        </button>
                        {u.activo ? (
                          <button
                            type="button"
                            onClick={() => toggleActivo(u.id)}
                            title="Suspender Usuario"
                            className="rounded p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                          >
                            <span className="material-symbols-outlined text-[18px]">person_off</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => toggleActivo(u.id)}
                              title="Reactivar Usuario"
                              className="rounded p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                            >
                              <span className="material-symbols-outlined text-[18px]">how_to_reg</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeUser(u.id)}
                              title="Eliminar Registro Definitivo"
                              className="rounded p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container hover:text-status-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete_forever</span>
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col items-center justify-between gap-space-sm bg-surface-container-low px-space-md py-space-sm sm:flex-row">
            <div className="flex items-center gap-space-xs font-label-sm text-label-sm text-on-surface-variant">
              <span className="material-symbols-outlined text-[16px]">verified</span>
              <span>Padrón oficial validado con Registro Municipal de Recursos Humanos</span>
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
                  className="rounded bg-pure-white p-1 text-on-surface-variant shadow-sm transition-colors hover:text-on-surface disabled:opacity-40"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => changePage(1)}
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

      {showModal && <NewUserModal existingUsers={users} onClose={() => setShowModal(false)} onCreated={handleCreated} />}
    </AppLayout>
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

function NewUserModal({ existingUsers, onClose, onCreated }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [tempPassword] = useState(genTempPassword);
  const [copied, setCopied] = useState(false);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function copyPassword() {
    navigator.clipboard?.writeText(tempPassword).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (!form.correo.trim() || !form.nombre.trim()) return;
    // El consecutivo se calcula a partir de los IDs existentes (USR-001…USR-008)
    // para no repetir uno ya asignado.
    const nextNumber = Math.max(0, ...existingUsers.map((u) => Number(u.id.slice(4)) || 0)) + 1;
    const id = `USR-${String(nextNumber).padStart(3, '0')}`;
    onCreated({
      id,
      nombre: form.nombre.trim(),
      cargo: 'Funcionario DIF Municipal',
      correo: `${form.correo.trim().toLowerCase()}@dif.gob.mx`,
      rol: form.rol,
      activo: form.activo,
      ultimoAcceso: 'Sin accesos registrados',
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-inverse-surface/60 p-space-md backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-pure-white shadow-xl">
        <div className="flex items-center justify-between bg-primary-container px-space-lg py-space-md text-pure-white shadow-md">
          <div className="flex items-center gap-space-sm">
            <span className="material-symbols-outlined text-[24px] text-warm-sand">person_add</span>
            <div className="flex flex-col">
              <h2 className="font-headline-sm text-headline-sm text-pure-white">Alta de Nuevo Usuario</h2>
              <span className="font-label-sm text-label-sm text-warm-sand">Registro en Sistema de Control DIF Municipal</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-deep-wine-dark/40 text-pure-white transition-colors hover:bg-deep-wine-dark"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex max-h-[70vh] flex-col gap-space-md overflow-y-auto p-space-lg">
          <div className="flex flex-col gap-space-xs">
            <label htmlFor="input-correo" className="flex items-center gap-1 font-label-md text-label-md text-on-surface">
              <span>Correo Institucional</span>
              <span className="text-status-danger">*</span>
            </label>
            <div className="flex items-center overflow-hidden rounded-lg bg-surface-container-low focus-within:ring-2 focus-within:ring-primary">
              <span className="material-symbols-outlined px-3 text-[20px] text-on-surface-variant">alternate_email</span>
              <input
                id="input-correo"
                type="text"
                required
                value={form.correo}
                onChange={(e) => set('correo', e.target.value.replace(/[^a-zA-Z.]/g, ''))}
                placeholder="nombre.apellido"
                className="flex-1 bg-transparent py-2.5 font-data-mono-md text-data-mono-md text-on-surface outline-none placeholder:text-on-surface-variant/50"
              />
              <span className="select-none px-space-md py-2.5 font-data-mono-md text-data-mono-md font-semibold text-primary">
                @dif.gob.mx
              </span>
            </div>
            {existingUsers.some((u) => u.correo === `${form.correo.trim().toLowerCase()}@dif.gob.mx`) && form.correo && (
              <span className="font-body-sm text-body-sm text-status-danger">Ya existe un usuario con este correo.</span>
            )}
          </div>

          <div className="flex flex-col gap-space-xs">
            <label htmlFor="input-nombre" className="flex items-center gap-1 font-label-md text-label-md text-on-surface">
              <span>Nombre Completo y Apellidos</span>
              <span className="text-status-danger">*</span>
            </label>
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">badge</span>
              <input
                id="input-nombre"
                type="text"
                required
                value={form.nombre}
                onChange={(e) => set('nombre', e.target.value)}
                placeholder="Ej. Lic. Gabriel Morales Huerta"
                className="w-full rounded-lg bg-surface-container-low py-2.5 pl-10 pr-space-md font-body-md text-body-md text-on-surface outline-none transition-all placeholder:text-on-surface-variant/50 focus:bg-pure-white focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          <div className="flex flex-col gap-space-xs">
            <label className="flex items-center justify-between font-label-md text-label-md text-on-surface">
              <span>
                Rol y Permisos Operativos <span className="text-status-danger">*</span>
              </span>
              <span className="font-label-sm text-label-sm text-on-surface-variant">Esquema RBAC</span>
            </label>
            <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-3">
              {Object.entries(ROLES).map(([key, r]) => (
                <label
                  key={key}
                  className={`relative flex cursor-pointer flex-col rounded-lg p-space-sm transition-all ${
                    form.rol === key ? 'bg-primary-fixed/40' : 'bg-surface-container-low hover:bg-surface-container'
                  }`}
                >
                  <input
                    type="radio"
                    name="user_role"
                    value={key}
                    checked={form.rol === key}
                    onChange={() => set('rol', key)}
                    className="sr-only"
                  />
                  <div className="mb-1 flex items-center justify-between">
                    <span className={`inline-flex rounded px-space-xs py-0.5 font-label-sm text-label-sm ${r.badge}`}>{r.label}</span>
                    {form.rol === key && <span className="material-symbols-outlined text-[18px] text-primary">check_circle</span>}
                  </div>
                  <span className="font-label-md text-label-md text-on-surface">{r.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-space-xs">
            <label className="flex items-center justify-between font-label-md text-label-md text-on-surface">
              <span>Contraseña Temporal Autogenerada</span>
              <span className="font-label-sm text-label-sm font-semibold text-status-warning">Expiración en 72 hrs</span>
            </label>
            <div className="flex items-center gap-space-sm">
              <div className="relative flex-1">
                <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">key</span>
                <input
                  readOnly
                  value={tempPassword}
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
            <span className="font-body-sm text-body-sm text-on-surface-variant">
              El funcionario deberá renovar su clave forzosamente al primer inicio de sesión.
            </span>
          </div>

          <label className="mt-space-xs flex items-center gap-space-sm rounded-lg bg-surface-container-low p-space-sm">
            <input
              type="checkbox"
              checked={form.activo}
              onChange={(e) => set('activo', e.target.checked)}
              className="h-5 w-5 cursor-pointer rounded accent-primary-container"
            />
            <div className="flex flex-col">
              <span className="font-label-md text-label-md text-on-surface">Estado Activo (Habilitar acceso inmediato)</span>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Se enviará credencial de acceso cifrada al correo institucional indicado.
              </span>
            </div>
          </label>

          <div className="mt-space-xs flex items-center justify-end gap-space-md pt-space-md">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-surface-container-high px-space-lg py-2.5 font-label-md text-label-md text-on-surface-variant transition-colors hover:bg-surface-container-highest hover:text-on-surface"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="flex items-center gap-space-xs rounded-lg bg-primary-container px-space-xl py-2.5 font-label-md text-label-md text-pure-white shadow-md transition-all duration-200 hover:bg-deep-wine-dark hover:shadow-lg active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2"
            >
              <span className="material-symbols-outlined text-[18px]">person_check</span>
              <span>Crear Usuario</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
