// Vocabulario de roles usado por el frontend (ver pantalla "Usuarios y Roles").
// El rol viaja en el JWT (usuarios.rol) y el backend aplica la misma regla con
// requireRole('admin','operador'); cualquier usuario con rol distinto de
// 'admin' u 'operador' se trata como solo-lectura (Consultor) por seguridad —
// nunca al revés.
export const ROLE_LABELS = {
  admin: 'Administrador',
  operador: 'Operador / Auxiliar',
  consultor: 'Consultor',
};

export function roleLabel(rol) {
  return ROLE_LABELS[rol] || 'Consultor';
}

export function roleBadgeClass(rol) {
  if (rol === 'admin') return 'bg-primary-container text-on-primary';
  if (rol === 'operador') return 'bg-secondary text-pure-white';
  return 'bg-warm-sand text-on-surface';
}

// Admin y Operador pueden dar de alta, editar o dar de baja registros.
// Cualquier otro rol (Consultor y variantes futuras) es solo-lectura.
export function canManage(rol) {
  return rol === 'admin' || rol === 'operador';
}

export function isAdmin(rol) {
  return rol === 'admin';
}
