// Roles autorizados a mutar datos (alta/edición/baja). Cualquier otro rol
// —incluido 'consultor' y el valor legado 'trabajador_social'— se deniega
// por defecto (principio de menor privilegio), reflejando exactamente la
// misma regla que ya aplica el frontend en canManage() (ver
// frontend/src/utils/roles.js), para que UI y API queden consistentes.
const WRITE_ROLES = new Set(['admin', 'operador']);

// Se monta después de requireAuth, que ya deja el payload del JWT en
// req.user. Sin argumentos usa WRITE_ROLES; pasar roles explícitos permite
// endpoints más restrictivos en el futuro (p. ej. solo 'admin').
export function requireRole(...roles) {
  const allowed = roles.length > 0 ? new Set(roles) : WRITE_ROLES;

  return function (req, res, next) {
    if (!allowed.has(req.user?.rol)) {
      return res.status(403).json({ error: 'No tiene permisos para realizar esta acción' });
    }
    next();
  };
}
