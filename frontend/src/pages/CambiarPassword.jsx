import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import logoDif from '../assets/logo-dif.jpg';

// Misma regla que utils/contrasenas.js (problemaDeContrasena) en el backend.
const LONGITUD_MINIMA = 10;
function problemaDeContrasena(clave) {
  if (clave.length < LONGITUD_MINIMA) return `Debe tener al menos ${LONGITUD_MINIMA} caracteres.`;
  if (clave.length > 72) return 'Debe tener como máximo 72 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(clave) || !/\d/.test(clave)) return 'Debe combinar letras y números.';
  return null;
}

// Cambio de contraseña del propio usuario. Con `obligatorio` (contraseña temporal
// recién asignada o restablecida por el Administrador) App la muestra en lugar de
// cualquier otra pantalla hasta que se complete; el backend también bloquea el resto
// de la API mientras tanto (middleware/auth.js).
export default function CambiarPassword({ obligatorio = false }) {
  const { user, cambiarPassword, logout } = useAuth();
  const navigate = useNavigate();
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  const problema = nueva ? problemaDeContrasena(nueva) : null;
  const noCoinciden = confirmar !== '' && confirmar !== nueva;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (problemaDeContrasena(nueva)) return setError(problemaDeContrasena(nueva));
    if (nueva !== confirmar) return setError('La confirmación no coincide con la nueva contraseña.');
    if (nueva === actual) return setError('La nueva contraseña debe ser distinta de la actual.');
    setGuardando(true);
    try {
      await cambiarPassword(actual, nueva);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo cambiar la contraseña. Intente de nuevo.');
      setGuardando(false);
    }
  }

  function salir() {
    logout();
    navigate('/login', { replace: true });
  }

  const inputClass =
    'h-11 w-full rounded border border-solid border-border-subtle bg-surface-container-lowest px-3 font-data-mono-md text-data-mono-md tracking-wider text-on-surface shadow-sm outline-none transition-[border-color,box-shadow] focus:border-primary-container focus:ring-4 focus:ring-primary-fixed/70';

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-surface-neutral p-space-md font-body-md text-body-md text-on-surface antialiased">
      <div className="relative w-full max-w-[460px] overflow-hidden rounded-xl bg-pure-white shadow-xl">
        <div className="h-1.5 w-full bg-gradient-to-r from-warm-sand via-primary-container to-warm-sand" />
        <div className="flex flex-col gap-space-md px-space-lg py-space-lg sm:px-space-xl">
          <div className="flex flex-col items-center text-center">
            <div className="mb-space-sm flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-surface-container shadow-sm">
              <img src={logoDif} alt="Logo DIF" className="h-full w-full object-cover" />
            </div>
            <h1 className="font-headline-sm text-headline-sm text-on-surface">
              {obligatorio ? 'Defina su contraseña' : 'Cambiar contraseña'}
            </h1>
            <p className="mt-space-xs font-body-sm text-body-sm text-on-surface-variant">
              {obligatorio
                ? `${user?.nombre || 'Usuario'}, su cuenta tiene una contraseña temporal. Reemplácela para continuar.`
                : 'Al guardar se cerrarán sus sesiones abiertas en otros equipos.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-space-md">
            {error && (
              <div role="alert" className="flex items-start gap-2 rounded border-l-4 border-status-danger bg-error-container px-space-sm py-space-sm font-body-sm text-body-sm text-on-error-container">
                <span className="material-symbols-outlined shrink-0 text-[18px]">error</span>
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="pw-actual" className="font-label-md text-label-md">
                {obligatorio ? 'Contraseña temporal' : 'Contraseña actual'}
              </label>
              <input
                id="pw-actual"
                type={mostrar ? 'text' : 'password'}
                required
                autoFocus
                autoComplete="current-password"
                value={actual}
                onChange={(e) => setActual(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="pw-nueva" className="font-label-md text-label-md">
                Nueva contraseña
              </label>
              <input
                id="pw-nueva"
                type={mostrar ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={nueva}
                onChange={(e) => setNueva(e.target.value)}
                aria-describedby="pw-regla"
                aria-invalid={Boolean(problema)}
                className={inputClass}
              />
              <span id="pw-regla" className={`font-body-sm text-[12px] ${problema ? 'text-status-danger' : 'text-on-surface-variant'}`}>
                {problema || `Mínimo ${LONGITUD_MINIMA} caracteres, con letras y números.`}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="pw-confirmar" className="font-label-md text-label-md">
                Confirmar nueva contraseña
              </label>
              <input
                id="pw-confirmar"
                type={mostrar ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmar}
                onChange={(e) => setConfirmar(e.target.value)}
                aria-invalid={noCoinciden}
                className={inputClass}
              />
              {noCoinciden && <span className="font-body-sm text-[12px] text-status-danger">No coincide con la nueva contraseña.</span>}
            </div>

            <label className="flex cursor-pointer select-none items-center gap-2">
              <input type="checkbox" checked={mostrar} onChange={(e) => setMostrar(e.target.checked)} className="h-4 w-4 accent-[#8C1642]" />
              <span className="font-body-sm text-body-sm text-on-surface-variant">Mostrar contraseñas</span>
            </label>

            <div className="flex items-center justify-end gap-space-sm pt-space-xs">
              <button
                type="button"
                onClick={obligatorio ? salir : () => navigate(-1)}
                className="h-10 rounded-lg bg-surface-container px-space-md font-label-md text-label-md text-on-surface transition-colors hover:bg-surface-container-high"
              >
                {obligatorio ? 'Cerrar sesión' : 'Cancelar'}
              </button>
              <button
                type="submit"
                disabled={guardando || Boolean(problema) || noCoinciden}
                className="h-10 rounded-lg bg-primary-container px-space-md font-label-md text-label-md font-semibold text-on-primary shadow-sm transition-colors hover:bg-deep-wine-dark disabled:cursor-not-allowed disabled:opacity-60"
              >
                {guardando ? 'Guardando…' : 'Guardar contraseña'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
