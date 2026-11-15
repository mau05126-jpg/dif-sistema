// Documentos que integran el Expediente Integral de Registro (catálogo único),
// como lista con viñetas. Lo usan la Biblioteca Digital (Escuelas) y el detalle
// del beneficiario, para que el expediente se lea igual en ambas pantallas.
export default function ContenidoExpediente({ contenido, nota }) {
  return (
    <div className="flex flex-col gap-0.5 font-body-sm text-body-sm text-on-surface-variant">
      <span>Integra:</span>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pl-space-xs">
        {contenido.map((c) => (
          <li key={c} className="flex items-center gap-1">
            <span aria-hidden="true" className="material-symbols-outlined text-[14px] text-primary-container">check_small</span>
            {c}
          </li>
        ))}
      </ul>
      {nota && <span className="text-[12px] italic">{nota}</span>}
    </div>
  );
}
