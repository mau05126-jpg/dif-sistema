// Cuentas de demostración que se siembran SOLO fuera de producción (db/database.js).
// Sus contraseñas son públicas por diseño: sirven para probar las vistas de cada rol
// en local y como respaldo de la suite (tests/helpers.mjs) cuando no se definen las
// variables QA_*. En producción la siembra se omite y el administrador exige
// ADMIN_PASSWORD propio (12+ caracteres).
export const ADMIN_DEMO = { email: 'admin@dif.local', password: 'admin123' };

export const ROLES_DEMO = [
  { email: 'operador@dif.local', password: 'operador123', nombre: 'Operador Demo', rol: 'operador' },
  { email: 'consultor@dif.local', password: 'consultor123', nombre: 'Consultor Demo', rol: 'consultor' },
];
