import client from '../api/client.js';

/**
 * Pide al backend la exportación de un listado (POST con { formato: 'pdf' | 'xlsx', ...filtros }),
 * descarga el archivo emitido con su nombre de folio y devuelve { folio, nombre }.
 * Si falla, lanza un Error con el mensaje del servidor (que llega como Blob).
 */
export async function descargarExportacion(ruta, cuerpo) {
  try {
    const res = await client.post(ruta, cuerpo, { responseType: 'blob' });
    const disposicion = res.headers['content-disposition'] || '';
    const nombre = /filename="?([^";]+)"?/.exec(disposicion)?.[1] || `exportacion.${cuerpo.formato}`;
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { folio: res.headers['x-reporte-folio'] || nombre.replace(/\.\w+$/, ''), nombre };
  } catch (err) {
    let mensaje = 'No se pudo generar el archivo. Intente de nuevo.';
    const datos = err.response?.data;
    if (datos instanceof Blob) {
      try {
        mensaje = JSON.parse(await datos.text()).error || mensaje;
      } catch {
        // respuesta sin JSON: se queda el mensaje genérico
      }
    }
    throw new Error(mensaje);
  }
}
