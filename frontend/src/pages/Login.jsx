import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import logoDif from '../assets/logo-dif.jpg';
import { cicloEscolarActual } from '../utils/cicloEscolar.js';

const REMEMBER_KEY = 'dif_remember_email';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();

  // Se lee en el estado inicial (no en un useEffect) para que autoFocus pueda
  // decidir en el primer render si enfocar el correo o la contraseña.
  const [email, setEmail] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [error, setError] = useState('');
  // Cambia en cada intento fallido para volver a montar el aviso y repetir la animación.
  const [errorKey, setErrorKey] = useState(0);
  const [status, setStatus] = useState('idle'); // idle | loading | success

  const inputClass = `h-11 w-full rounded border border-solid bg-surface-container-lowest pl-10 text-on-surface shadow-sm outline-none transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-outline hover:border-border-strong focus:border-primary-container focus:bg-pure-white focus:ring-4 focus:ring-primary-fixed/70 ${
    error ? 'border-status-danger' : 'border-border-subtle'
  }`;

  function clearError() {
    if (error) setError('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setStatus('loading');
    try {
      await login(email.trim(), password);
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, email.trim());
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      setStatus('success');
      setTimeout(() => navigate('/'), 500);
    } catch (err) {
      setError(err.response?.data?.error || 'Credenciales inválidas. Verifique su correo y contraseña.');
      setErrorKey((k) => k + 1);
      setStatus('idle');
    }
  }

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-surface-neutral p-space-md font-body-md text-body-md text-on-surface antialiased">
      <div className="relative mx-auto flex w-full max-w-[460px] flex-col items-center">
        {/* Institutional Top Ribbon Marker */}
        <div className="mb-space-sm h-1.5 w-24 rounded-full bg-warm-sand opacity-90 shadow-sm" />

        {/* Login Card */}
        <div className="relative w-full overflow-hidden rounded-xl bg-pure-white shadow-xl motion-safe:animate-fade-up">
          <div className="h-1.5 w-full bg-gradient-to-r from-warm-sand via-primary-container to-warm-sand" />
          <div className="flex flex-col px-space-lg pb-space-lg pt-space-lg sm:px-space-xl">
            {/* Crest header */}
            <div className="mb-space-md flex flex-col items-center text-center">
              <div className="relative mb-space-sm flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-surface-container shadow-sm">
                <img src={logoDif} alt="Logo DIF" className="h-full w-full object-cover" />
              </div>
              <div className="mb-space-sm inline-flex items-center gap-1.5 rounded-full bg-surface-container-low px-space-sm py-0.5 shadow-sm">
                <span className="h-2 w-2 rounded-full bg-status-success motion-safe:animate-pulse" />
                <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wide text-on-surface-variant">
                  Ciclo Escolar {cicloEscolarActual().replace('-', ' - ')} | Portal Administrativo
                </span>
              </div>
              <h1 className="font-headline-sm text-headline-sm leading-snug text-on-surface">
                Sistema de Información DIF
              </h1>
              <p className="mt-0.5 font-headline-sm text-[16px] font-medium leading-tight text-primary-container">
                San Felipe del Progreso
              </p>
              <p className="mt-space-xs max-w-xs font-body-sm text-body-sm text-on-surface-variant">
                Programa de Desayunos Escolares • Acceso a Funcionarios
              </p>
            </div>

            {/* Form */}
            <form className="flex flex-col gap-space-md" onSubmit={handleSubmit}>
              {error && (
                <div
                  key={errorKey}
                  id="login-error"
                  role="alert"
                  className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-danger bg-error-container px-space-sm py-space-sm font-body-sm text-body-sm font-medium text-on-error-container motion-safe:animate-shake"
                >
                  <span className="material-symbols-outlined shrink-0 text-[18px]">error</span>
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col gap-1.5 text-left">
                <label
                  htmlFor="govEmail"
                  className="flex items-center justify-between font-label-md text-label-md text-on-surface"
                >
                  <span>Correo Electrónico Institucional</span>
                  <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">GOB.MX</span>
                </label>
                <div className="group relative flex items-center">
                  <div className="pointer-events-none absolute left-3.5 flex items-center text-on-surface-variant transition-colors group-focus-within:text-primary-container">
                    <span className="material-symbols-outlined text-[20px]">mail</span>
                  </div>
                  <input
                    id="govEmail"
                    name="email"
                    type="email"
                    required
                    autoFocus={!email}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearError();
                    }}
                    placeholder="usuario@dif.gob.mx"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'login-error' : undefined}
                    className={`${inputClass} pr-3 font-body-md text-body-md`}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5 text-left">
                <label
                  htmlFor="govPassword"
                  className="flex items-center justify-between font-label-md text-label-md text-on-surface"
                >
                  <span>Contraseña de Acceso</span>
                  <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">ALFANUMÉRICA</span>
                </label>
                <div className="group relative flex items-center">
                  <div className="pointer-events-none absolute left-3.5 flex items-center text-on-surface-variant transition-colors group-focus-within:text-primary-container">
                    <span className="material-symbols-outlined text-[20px]">lock</span>
                  </div>
                  <input
                    id="govPassword"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoFocus={Boolean(email)}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      clearError();
                    }}
                    onKeyUp={(e) => setCapsLock(e.getModifierState('CapsLock'))}
                    onBlur={() => setCapsLock(false)}
                    placeholder="••••••••••••"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'login-error' : undefined}
                    className={`${inputClass} pr-11 font-data-mono-md text-data-mono-md tracking-wider`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-pressed={showPassword}
                    className="absolute right-2.5 flex items-center justify-center rounded p-1 text-on-surface-variant transition-colors hover:text-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container"
                  >
                    <span className="material-symbols-outlined text-[20px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
                {capsLock && (
                  <p className="flex items-center gap-1 font-body-sm text-[12px] text-status-warning">
                    <span className="material-symbols-outlined text-[16px]">keyboard_capslock</span>
                    Bloq Mayús está activado
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex cursor-pointer select-none items-center gap-2">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="h-4 w-4 cursor-pointer rounded accent-[#8C1642] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-container focus-visible:ring-offset-2"
                  />
                  <span className="font-body-sm text-body-sm text-on-surface-variant">Recordar mi correo</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowRecovery((v) => !v)}
                  aria-expanded={showRecovery}
                  aria-controls="recovery-notice"
                  className="font-label-md text-label-md text-secondary underline-offset-2 transition-colors hover:text-deep-wine-dark hover:underline focus-visible:text-deep-wine-dark focus-visible:underline focus-visible:outline-none"
                >
                  Recuperar contraseña
                </button>
              </div>

              {showRecovery && (
                <div
                  id="recovery-notice"
                  className="flex items-start gap-2 rounded border-0 border-l-4 border-solid border-status-info bg-surface-container-low px-space-sm py-space-sm font-body-sm text-body-sm text-on-surface-variant motion-safe:animate-fade-up"
                >
                  <span className="material-symbols-outlined shrink-0 text-[18px] text-status-info">info</span>
                  <span>Para restablecer su contraseña, contacte al Administrador del sistema DIF.</span>
                </div>
              )}

              <button
                type="submit"
                disabled={status === 'loading' || status === 'success'}
                aria-busy={status === 'loading'}
                className={`group mt-space-xs flex h-11 w-full items-center justify-center gap-2 rounded font-label-md text-label-md uppercase tracking-wide text-on-primary shadow-md transition-[background-color,box-shadow,transform] duration-300 hover:shadow-lg active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warm-sand focus-visible:ring-offset-2 disabled:cursor-wait ${
                  status === 'success' ? 'bg-status-success' : 'bg-primary-container hover:bg-deep-wine-dark'
                }`}
              >
                {status === 'loading' && (
                  <>
                    <svg className="h-4 w-4 animate-spin text-pure-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                      />
                    </svg>
                    <span>Validando Credenciales...</span>
                  </>
                )}
                {status === 'success' && (
                  <>
                    <span className="material-symbols-outlined text-[18px]">check_circle</span>
                    <span>Acceso Autorizado</span>
                  </>
                )}
                {status === 'idle' && (
                  <>
                    <span>Iniciar Sesión</span>
                    <span className="material-symbols-outlined text-[18px] transition-transform duration-200 group-hover:translate-x-0.5">
                      arrow_forward
                    </span>
                  </>
                )}
              </button>
            </form>

            <div className="relative my-space-md flex items-center justify-center">
              <div className="h-px w-full bg-surface-container-high" />
              <span className="absolute bg-pure-white px-3 font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">
                Acceso Seguro Gubernamental
              </span>
            </div>

            <div className="flex items-center justify-center gap-2 rounded bg-surface-container-low p-space-sm text-center">
              <span
                className="material-symbols-outlined shrink-0 text-[18px] text-warm-sand"
                style={{ fontVariationSettings: "'FILL' 1" }}
              >
                verified_user
              </span>
              <p className="font-data-mono-sm text-data-mono-sm font-medium text-on-surface-variant">
                Autenticación Segura mediante Tokens JWT & Bcrypt
              </p>
            </div>
          </div>
          <div className="h-1 w-full bg-surface-container-high" />
        </div>

        <footer className="mt-space-lg max-w-sm px-space-sm text-center">
          <div className="mb-1 flex items-center justify-center gap-1.5 text-on-surface-variant">
            <span className="material-symbols-outlined text-[16px] text-warm-sand">shield</span>
            <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wider text-on-surface">
              Gobierno Municipal Constitucional
            </span>
          </div>
          <p className="font-body-sm text-[12px] leading-relaxed text-on-surface-variant">
            © {new Date().getFullYear()} Sistema DIF Municipal de San Felipe del Progreso, Estado de México. Todos
            los derechos reservados.
          </p>
        </footer>
      </div>
    </main>
  );
}
