// Estado de registro del beneficiario (beneficiarios.estado_registro). Lo calcula el
// backend (services/estadoRegistro.js) a partir de los datos y del expediente; aquí
// solo se presenta. El orden es el del avance del trámite.
export const ESTADOS_REGISTRO = {
  preregistro: {
    etiqueta: 'Preregistro',
    descripcion: 'En el padrón; faltan datos del Formato de Pre-registro y Registro',
    icono: 'pending',
    clase: 'bg-tertiary-fixed text-on-tertiary-fixed',
  },
  registro_completo: {
    etiqueta: 'Registro completo',
    descripcion: 'Datos completos; falta el Expediente Integral del ciclo vigente',
    icono: 'assignment_turned_in',
    clase: 'bg-secondary text-pure-white',
  },
  documentacion_entregada: {
    etiqueta: 'Documentación entregada',
    descripcion: 'Datos completos y Expediente Integral del ciclo vigente',
    icono: 'verified',
    clase: 'bg-status-success text-pure-white',
  },
  baja: {
    etiqueta: 'Baja',
    descripcion: 'Dado de baja del padrón',
    icono: 'person_off',
    clase: 'bg-surface-container-high text-on-surface-variant',
  },
};

export const ORDEN_ESTADOS = ['preregistro', 'registro_completo', 'documentacion_entregada', 'baja'];

// Conteo ACUMULADO por etapa. El backend cuenta a cada alumno solo en su etapa actual;
// quien ya entregó documentación también tiene su registro completo, así que cuenta en ambas.
export const acumularEtapas = (estados = {}) => ({
  ...estados,
  registro_completo: Number(estados.registro_completo || 0) + Number(estados.documentacion_entregada || 0),
});

export const etiquetaEstado = (estado) => ESTADOS_REGISTRO[estado]?.etiqueta || 'Sin estado';

export function EstadoRegistroBadge({ estado, className = '' }) {
  const e = ESTADOS_REGISTRO[estado];
  if (!e) return <span className="font-label-sm text-label-sm text-on-surface-variant">—</span>;
  return (
    <span
      title={e.descripcion}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2.5 py-1 font-label-sm text-label-sm font-semibold shadow-xs ${e.clase} ${className}`}
    >
      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
        {e.icono}
      </span>
      {e.etiqueta}
    </span>
  );
}
