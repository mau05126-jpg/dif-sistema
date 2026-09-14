import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { IconArrowRight, IconEye, IconEyeOff, IconLock, IconMail, IconShieldCheck, IconSpinner } from '../components/icons.jsx';

const REMEMBER_KEY = 'dif_remember_email';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
    setLoading(true);
    try {
      await login(email.trim(), password);
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, email.trim());
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo iniciar sesión. Verifique sus credenciales.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 font-sans text-slate-800 antialiased">
      {/* Institutional top bar */}
      <header className="flex w-full items-center justify-between border-b border-slate-200 bg-white px-8 py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white font-bold">
            D
          </div>
          <span className="text-sm font-bold uppercase tracking-tight text-primary">
            DIF · Registro de Beneficiarios
          </span>
        </div>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-500">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success-light px-2.5 py-1 text-success-hover">
            <span className="h-2 w-2 rounded-full bg-success" /> Servidor en Línea
          </span>
        </div>
      </header>

      {/* Login card */}
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-8 shadow-xl shadow-slate-200/60 sm:p-10">
          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex rounded-2xl border border-primary/20 bg-primary/10 p-3 text-primary shadow-sm">
              <IconShieldCheck className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-bold leading-snug tracking-tight text-slate-900">
              Sistema de Información DIF
            </h1>
            <p className="mt-1.5 text-sm font-semibold text-primary">Registro de Beneficiarios</p>
            <p className="mt-1 text-xs text-slate-500">
              Ingrese sus credenciales institucionales para acceder al portal
            </p>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit}>
            {error && (
              <div className="flex items-center gap-2 rounded-lg border border-danger/20 bg-danger-light px-3.5 py-2.5 text-sm font-medium text-danger-hover">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="email" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-700">
                Correo Electrónico
              </label>
              <div className="relative rounded-lg shadow-sm">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                  <IconMail className="h-5 w-5" />
                </div>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="usuario@dif.local"
                  className="block w-full rounded-lg border border-slate-300 bg-slate-50/50 py-2.5 pl-11 pr-3 text-sm font-medium text-slate-900 outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-700">
                Contraseña
              </label>
              <div className="relative rounded-lg shadow-sm">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                  <IconLock className="h-5 w-5" />
                </div>
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="block w-full rounded-lg border border-slate-300 bg-slate-50/50 py-2.5 pl-11 pr-10 text-sm font-medium text-slate-900 outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? <IconEyeOff className="h-4 w-4" /> : <IconEye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex cursor-pointer select-none items-center gap-2">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                />
                <span className="text-xs font-medium text-slate-600">Recuérdame</span>
              </label>
              <button
                type="button"
                onClick={() => alert('Contacte al administrador del sistema para restablecer su contraseña.')}
                className="text-xs font-semibold text-primary transition hover:text-primary-active hover:underline"
              >
                Recuperar contraseña
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-white shadow-md shadow-primary/20 transition duration-150 hover:bg-primary-hover hover:shadow-lg active:bg-primary-active disabled:cursor-not-allowed disabled:opacity-70"
            >
              {loading ? (
                <>
                  <IconSpinner className="h-4 w-4" />
                  <span>Ingresando...</span>
                </>
              ) : (
                <>
                  <span>Iniciar Sesión</span>
                  <IconArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-2 border-t border-slate-100 pt-5 text-center text-xs text-slate-400">
            <IconShieldCheck className="h-4 w-4 flex-shrink-0 text-success" />
            <span>Acceso restringido a personal autorizado del DIF</span>
          </div>
        </div>
      </main>

      <footer className="w-full border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        <p>© {new Date().getFullYear()} DIF · Sistema de Registro de Beneficiarios</p>
      </footer>
    </div>
  );
}
