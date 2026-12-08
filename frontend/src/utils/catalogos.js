// Catálogos fijos de la interfaz. Los planteles (CCT, turno, ruta…) NO van aquí:
// salen siempre de la tabla `escuelas` por GET /api/escuelas.

// Grados escolares que acepta la ficha (el backend valida 1–6; preescolar y
// secundaria solo tienen 1° a 3°, lo revisa la ficha según el nivel del plantel).
export const GRADOS = ['1', '2', '3', '4', '5', '6'];

// Valor especial del filtro de ruta para planteles sin ruta asignada (mismo que el backend).
export const SIN_RUTA = 'sin_ruta';
