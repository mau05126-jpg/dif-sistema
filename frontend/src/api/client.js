import axios from 'axios';

// En desarrollo, '/api' pasa por el proxy de Vite. En Vercel, VITE_API_URL apunta a la
// API del VPS (p. ej. https://api.dominio/api); se fija al compilar.
const client = axios.create({ baseURL: import.meta.env.VITE_API_URL ?? '/api' });

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('dif_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

client.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('dif_token');
      localStorage.removeItem('dif_user');
      if (window.location.pathname !== '/login') {
        window.location.assign('/login');
      }
    }
    // Contraseña temporal pendiente (p. ej. el Administrador la restableció con la
    // sesión abierta): se marca la sesión y App muestra la pantalla de cambio.
    if (err.response?.status === 403 && err.response.data?.codigo === 'CAMBIO_PASSWORD') {
      try {
        const user = JSON.parse(localStorage.getItem('dif_user') || 'null');
        if (user && !user.debeCambiarPassword) {
          localStorage.setItem('dif_user', JSON.stringify({ ...user, debeCambiarPassword: true }));
          window.location.assign('/');
        }
      } catch {
        // dif_user ilegible: el siguiente 401 llevará al login.
      }
    }
    return Promise.reject(err);
  }
);

export default client;
