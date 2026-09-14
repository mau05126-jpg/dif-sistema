import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

const REMEMBER_KEY = 'dif_remember_email';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('idle'); // idle | loading | success

  useEffect(() => {
    const saved = localStorage.getItem(REMEMBER_KEY);
    if (saved) {
      setEmail(saved);
      setRemember(true);
    }
  }, []);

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
      setStatus('idle');
    }
  }

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-surface-neutral p-space-md font-body-md text-body-md text-on-surface antialiased">
      <div className="flex w-full flex-col items-center justify-center py-space-xl">
        <div className="relative mx-auto flex w-full max-w-[460px] flex-col items-center">
          {/* Institutional Top Ribbon Marker */}
          <div className="mb-space-sm h-1.5 w-24 rounded-full bg-warm-sand opacity-90 shadow-sm" />

          {/* Login Card */}
          <div className="relative w-full overflow-hidden rounded-xl bg-pure-white shadow-xl">
            <div className="h-1.5 w-full bg-gradient-to-r from-warm-sand via-primary-container to-warm-sand" />
            <div className="flex flex-col px-space-lg pb-space-lg pt-space-lg sm:px-space-xl">
              {/* Crest header */}
              <div className="mb-space-md flex flex-col items-center text-center">
                <div className="relative mb-space-sm flex h-16 w-16 items-center justify-center rounded-full bg-surface-container shadow-sm">
                  <svg className="h-10 w-10 text-primary-container" fill="none" viewBox="0 0 48 48">
                    <path
                      d="M24 4L7 11V22C7 32.5 14.2 42.3 24 44C33.8 42.3 41 32.5 41 22V11L24 4Z"
                      fill="#8C1642"
                      fillOpacity="0.08"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2.5"
                    />
                    <path
                      d="M24 14V34M16 22H32M20 17L28 27M28 17L20 27"
                      stroke="#BF935E"
                      strokeLinecap="round"
                      strokeWidth="2.2"
                    />
                    <circle cx="24" cy="22" fill="#8C1642" r="3" />
                  </svg>
                  <div className="absolute -bottom-1 -right-1 rounded-full bg-warm-sand p-1 shadow">
                    <span className="material-symbols-outlined block text-[14px] leading-none text-pure-white">
                      account_balance
                    </span>
                  </div>
                </div>
                <div className="mb-space-sm inline-flex items-center gap-1.5 rounded-full bg-surface-container-low px-space-sm py-0.5 shadow-sm">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-status-success" />
                  <span className="font-label-sm text-label-sm font-semibold uppercase tracking-wide text-on-surface-variant">
                    Ciclo Escolar 2025 - 2026 | Portal Administrativo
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
                  <div className="rounded bg-error-container px-space-sm py-space-sm font-body-sm text-body-sm font-medium text-on-error-container">
                    {error}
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
                  <div className="relative flex items-center">
                    <div className="pointer-events-none absolute left-3.5 flex items-center text-on-surface-variant">
                      <span className="material-symbols-outlined text-[20px]">mail</span>
                    </div>
                    <input
                      id="govEmail"
                      name="email"
                      type="email"
                      required
                      autoFocus
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="usuario@dif.gob.mx"
                      className="h-[42px] w-full rounded bg-surface-container-lowest pl-10 pr-3 font-body-md text-body-md text-on-surface shadow-sm outline-none transition-all placeholder:text-outline focus:bg-pure-white focus:ring-2 focus:ring-primary-container"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 text-left">
                  <label
                    htmlFor="govPassword"
                    className="flex items-center justify-between font-label-md text-label-md text-on-surface"
                  >
                    <span>Contraseña de Acceso</span>
                    <span className="font-data-mono-sm text-data-mono-sm text-on-surface-variant">
                      ALFANUMÉRICA
                    </span>
                  </label>
                  <div className="relative flex items-center">
                    <div className="pointer-events-none absolute left-3.5 flex items-center text-on-surface-variant">
                      <span className="material-symbols-outlined text-[20px]">lock</span>
                    </div>
                    <input
                      id="govPassword"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="h-[42px] w-full rounded bg-surface-container-lowest pl-10 pr-11 font-data-mono-md text-data-mono-md tracking-wider text-on-surface shadow-sm outline-none transition-all placeholder:text-outline focus:bg-pure-white focus:ring-2 focus:ring-primary-container"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      title="Mostrar u ocultar contraseña"
                      aria-label="Alternar visibilidad de contraseña"
                      className="absolute right-2.5 flex items-center justify-center rounded p-1 text-on-surface-variant transition-colors hover:text-primary focus:outline-none"
                    >
                      <span className="material-symbols-outlined text-[20px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <label className="flex cursor-pointer select-none items-center gap-2">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      className="h-4 w-4 cursor-pointer rounded text-primary-container accent-[#8C1642] focus:outline-none focus:ring-0"
                    />
                    <span className="font-body-sm text-body-sm text-on-surface-variant">Recuérdame por 7 días</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => alert('Contacte al administrador del sistema para restablecer su contraseña.')}
                    className="font-label-md text-label-md text-secondary underline-offset-2 transition-colors hover:text-deep-wine-dark hover:underline focus:text-deep-wine-dark focus:outline-none"
                  >
                    Recuperar contraseña
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={status === 'loading' || status === 'success'}
                  className={`mt-space-xs flex h-11 w-full items-center justify-center gap-2 rounded font-label-md text-label-md uppercase tracking-wide text-on-primary shadow-md transition-all hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-warm-sand active:scale-[0.99] disabled:cursor-wait ${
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
                      <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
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
                  Cifrado AES-256 de Extremo a Extremo • Conexión SSL/TLS v1.3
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
      </div>
    </main>
  );
}
