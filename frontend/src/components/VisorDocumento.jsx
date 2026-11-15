import { useEffect, useRef, useState } from 'react';
import client from '../api/client.js';

export function formatoTamano(bytes) {
  if (!bytes && bytes !== 0) return '—';
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Visor de documentos (pantalla 14 "Visor PDF" de Stitch), compartido por el
// expediente del beneficiario y el repositorio por CCT de Escuelas. La API
// exige JWT en el encabezado, así que un <iframe src> directo no sirve: el archivo
// se descarga como Blob con el cliente autenticado y se muestra desde una URL
// local (blob:), que se libera al cerrar.
export default function VisorDocumento({ doc, onClose }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState('');
  const cerrarRef = useRef(null);
  // Ref para que el efecto de teclado/foco no se reinicie cada vez que el padre
  // se vuelve a renderizar con una función onClose nueva.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let urlLocal = null;
    let activo = true;
    client
      .get(`/documentos/${doc.id}/archivo`, { responseType: 'blob' })
      .then((res) => {
        if (!activo) return;
        urlLocal = URL.createObjectURL(res.data);
        setUrl(urlLocal);
      })
      .catch((err) => {
        if (!activo) return;
        setError(err.response?.status === 404 ? 'El documento ya no existe.' : 'No se pudo abrir el documento.');
      });
    return () => {
      activo = false;
      if (urlLocal) URL.revokeObjectURL(urlLocal);
    };
  }, [doc.id]);

  useEffect(() => {
    const anterior = document.activeElement;
    cerrarRef.current?.focus();
    function onKeyDown(e) {
      if (e.key === 'Escape') onCloseRef.current();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      anterior?.focus?.();
    };
  }, []);

  const esImagen = doc.mime.startsWith('image/');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inverse-surface/70 p-space-md backdrop-blur-sm motion-safe:animate-fade-up"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="visor-titulo"
        className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-pure-white shadow-2xl"
      >
        <div className="flex items-center justify-between gap-space-md bg-primary-container px-space-md py-space-sm text-on-primary">
          <div className="flex min-w-0 items-center gap-space-sm">
            <span aria-hidden="true" className="material-symbols-outlined text-[24px] text-warm-sand">
              {esImagen ? 'image' : 'picture_as_pdf'}
            </span>
            <div className="flex min-w-0 flex-col">
              <h3 id="visor-titulo" className="truncate font-headline-sm text-headline-sm leading-tight text-on-primary">
                {doc.etiqueta}
              </h3>
              <span className="truncate font-data-mono-sm text-data-mono-sm text-warm-sand">
                {doc.nombre_original} • {formatoTamano(doc.tamano_bytes)}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-space-xs">
            {url && (
              <a
                href={url}
                download={doc.nombre_original}
                className="flex items-center gap-1 rounded bg-pure-white/10 px-space-sm py-1.5 font-label-md text-label-md text-pure-white no-underline transition-colors hover:bg-pure-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[18px]">download</span>
                <span>Descargar</span>
              </a>
            )}
            <button
              ref={cerrarRef}
              type="button"
              onClick={onClose}
              aria-label="Cerrar visor"
              className="rounded p-1 text-pure-white transition-colors hover:text-warm-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[24px]">close</span>
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-surface-container">
          {error && (
            <p role="alert" className="flex items-center gap-2 font-body-md text-body-md text-status-danger">
              <span aria-hidden="true" className="material-symbols-outlined text-[20px]">error</span>
              {error}
            </p>
          )}
          {!error && !url && (
            <p className="flex items-center gap-2 font-body-md text-body-md text-on-surface-variant">
              <span aria-hidden="true" className="material-symbols-outlined motion-safe:animate-spin text-[20px]">
                progress_activity
              </span>
              Cargando documento…
            </p>
          )}
          {url && esImagen && <img src={url} alt={doc.etiqueta} className="max-h-full max-w-full object-contain" />}
          {url && !esImagen && <iframe src={url} title={doc.etiqueta} className="h-full w-full border-0 bg-pure-white" />}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-space-sm bg-surface-container-low px-space-md py-space-sm font-data-mono-sm text-data-mono-sm text-on-surface-variant">
          <span>
            Subido {doc.creado_en?.slice(0, 16)} {doc.subido_por ? `por ${doc.subido_por}` : ''}
          </span>
          {doc.sha256 && (
            <span title={`SHA-256 calculado en el servidor al recibir el archivo: ${doc.sha256}`}>
              SHA-256 {doc.sha256.slice(0, 16)}…
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
