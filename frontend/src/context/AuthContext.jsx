import { createContext, useContext, useState } from 'react';
import client from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('dif_user');
    return raw ? JSON.parse(raw) : null;
  });

  // { token, user } de /auth/login o /auth/cambiar-password.
  function guardarSesion(data) {
    localStorage.setItem('dif_token', data.token);
    localStorage.setItem('dif_user', JSON.stringify(data.user));
    setUser(data.user);
  }

  async function login(email, password) {
    const { data } = await client.post('/auth/login', { email, password });
    guardarSesion(data);
    return data.user;
  }

  // Reemplaza la contraseña; el servidor cierra las demás sesiones y entrega un token nuevo.
  async function cambiarPassword(actual, nueva) {
    const { data } = await client.post('/auth/cambiar-password', { actual, nueva });
    guardarSesion(data);
    return data.user;
  }

  function logout() {
    localStorage.removeItem('dif_token');
    localStorage.removeItem('dif_user');
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, cambiarPassword }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
