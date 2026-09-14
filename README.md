# DIF · Sistema de Registro de Beneficiarios

Sistema de gestión de casos para el registro de beneficiarios del DIF.

- **Frontend:** React 18 + Vite
- **Backend:** Express.js (API REST)
- **Base de datos:** SQLite (`better-sqlite3`), archivo local en `backend/data/dif.sqlite`
- **Auth:** JWT (login con correo/contraseña)

## Estructura

```
dif-sistema/
├── backend/    API Express + SQLite
└── frontend/   SPA React + Vite
```

## Puesta en marcha

Requiere Node.js 18+ (recomendado 20+).

```bash
# 1. Instalar dependencias
cd dif-sistema
npm run install:all

# 2. Configurar variables de entorno del backend
cp backend/.env.example backend/.env

# 3. Levantar backend (puerto 4000) y frontend (puerto 5173) juntos
npm run dev
```

O por separado, en dos terminales:

```bash
cd backend && npm run dev
cd frontend && npm run dev
```

La app queda en `http://localhost:5173` (el frontend hace proxy de `/api` hacia el backend en `:4000`).

## Cuenta inicial

Al iniciar por primera vez, el backend crea automáticamente un usuario administrador:

- **Correo:** `admin@dif.local`
- **Contraseña:** `admin123`

Cámbialos editando `backend/.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) **antes** del primer arranque (la siembra solo ocurre si la tabla `usuarios` está vacía), y define un `JWT_SECRET` propio antes de usar esto en producción.

## Modelo de datos

- **beneficiarios** — datos personales, contacto, situación socioeconómica
- **casos** — apoyos vinculados a un beneficiario (tipo, estado, prioridad, responsable)
- **notas_caso** — bitácora de seguimiento de cada caso
- **usuarios** — cuentas de acceso al sistema

## Funcionalidad incluida

- Login con JWT
- Alta / edición / baja (soft delete) de beneficiarios, con búsqueda por nombre/apellido/CURP
- Alta / edición de casos por beneficiario, con estado (abierto/en proceso/cerrado) y prioridad
- Bitácora de notas de seguimiento por caso
- Dashboard con conteos y casos recientes

## Notas para producción

- SQLite vive como archivo en disco: si esto se despliega en una plataforma serverless (funciones efímeras), el archivo **no persiste** entre invocaciones/instancias. Para producción real, usar un volumen persistente (VM/contenedor con disco) o migrar a una base de datos administrada.
- Define `JWT_SECRET` con un valor largo y aleatorio.
