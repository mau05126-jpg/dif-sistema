# DIF · Sistema de Registro de Beneficiarios

Sistema de gestión de casos para el registro de beneficiarios del DIF.

- **Frontend:** React 18 + Vite
- **Backend:** Express.js (API REST)
- **Base de datos:** MySQL (`mysql2`)
- **Auth:** JWT (login con correo/contraseña)

## Documentación

- [Documentación técnica](docs/DOCUMENTACION_TECNICA.md): arquitectura, base de datos, seguridad y cifrado, bitácora SHA-256, reportes, despliegue y pruebas.
- [Manual de usuario](docs/MANUAL_USUARIO.md): roles y permisos, planteles y rutas, beneficiarios, documentos, reportes y verificación de integridad.
- [deploy/](deploy/): plantillas de despliegue (`dif-deploy.sh`), respaldo (`dif-backup.sh`) y configuración de Nginx.

## Estructura

```
dif-sistema/
├── backend/    API Express + MySQL
└── frontend/   SPA React + Vite
```

## Puesta en marcha

Requiere Node.js 18+ (recomendado 20+) y un servidor MySQL 8+ accesible (local o remoto).

```bash
# 1. Instalar dependencias
cd dif-sistema
npm run install:all

# 2. Configurar variables de entorno del backend
cp backend/.env.example backend/.env
# Edita backend/.env con los datos de tu servidor MySQL
# (MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE).
# La base de datos indicada en MYSQL_DATABASE se crea automáticamente
# la primera vez si el usuario tiene permiso CREATE.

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

- **Correo y contraseña:** los de `ADMIN_EMAIL` / `ADMIN_PASSWORD` en `backend/.env`. Si se dejan vacíos en local, se usa la cuenta de demostración definida en `backend/src/db/cuentasDemo.js` (junto con las de Operador y Consultor, que solo se siembran fuera de producción).

Cámbialos editando `backend/.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) **antes** del primer arranque (la siembra solo ocurre si la tabla `usuarios` está vacía), y define un `JWT_SECRET` propio antes de usar esto en producción.

## Modelo de datos

- **beneficiarios** — datos personales, contacto, situación socioeconómica, escuela/CCT, grado/grupo, peso/talla y datos del tutor (nombre, CURP, teléfono)
- **casos** — apoyos vinculados a un beneficiario (tipo, estado, prioridad, responsable)
- **notas_caso** — bitácora de seguimiento de cada caso
- **usuarios** — cuentas de acceso al sistema

## Funcionalidad incluida

- Login con JWT
- Alta / edición / baja (soft delete) de beneficiarios, con búsqueda por nombre/apellido/CURP
- Alta / edición de casos por beneficiario, con estado (abierto/en proceso/cerrado) y prioridad
- Bitácora de notas de seguimiento por caso
- Dashboard con conteos y casos recientes

## Filtros territoriales: ruta, localidad y turno

El padrón DIFEM no trae el dato de *ruta*. Por eso el sistema guarda la **ruta de distribución** en `escuelas.ruta` (opcional, hasta 50 caracteres, en mayúsculas). La captura el personal en **Escuelas → Alta/Edición de plantel**, y cada cambio queda en la auditoría. Las cargas del padrón no la sobrescriben. La columna y su índice se crean al arrancar la API con una migración idempotente (`migrarRutaEscuelas` en `backend/src/db/database.js`).

| Filtro | Dónde |
|---|---|
| Ruta (y "sin ruta") | Escuelas, Búsqueda Avanzada, reportes REP-RUT-06 y REP-PAD-01 (columna Ruta) |
| Localidad | Búsqueda Avanzada, Escuelas, reporte REP-LOC-04 |
| Turno | Escuelas, Búsqueda Avanzada, reporte REP-TUR-05 |
| Estado de registro y estatus | Beneficiarios, Búsqueda Avanzada |
| CCT / nombre de escuela | Escuelas, Beneficiarios, Búsqueda Avanzada |

## Exportaciones y reportes por periodo

- **Listados nominales en PDF y Excel (.xlsx):** Beneficiarios (`POST /api/beneficiarios/exportar`), Búsqueda Avanzada (`POST /api/beneficiarios/busqueda/exportar`), catálogo de Escuelas (`POST /api/escuelas/exportar`) y lista nominal por plantel (`POST /api/escuelas/:cct/alumnos/exportar`). Cada archivo se emite con folio (`LST-…`) y SHA-256, queda en `reportes_emitidos` y en la auditoría, y se vuelve a descargar desde el histórico de Reportes Oficiales.
- **Reportes por ciclo y por periodo:** todos los reportes aceptan `ciclo`. Los marcados con `porPeriodo` (padrón, turnos, rutas y actividad) también aceptan `fecha_inicio` / `fecha_fin` (AAAA-MM-DD, ambas incluidas; si solo llega una, la otra se toma del inicio o del fin del ciclo). REP-ACT-07 muestra altas, expedientes, evidencias y bajas del periodo.
- **Indicadores:** en el Dashboard, *Expedientes pendientes* = alumnos activos en `preregistro` + `registro_completo`, con el mismo criterio de `estado_registro` que la cobertura documental.

## Respaldos cifrados

Los respaldos (`mysqldump`) se guardan cifrados con AES-256-GCM, usando una llave **exclusiva para respaldos** (distinta de `CIFRADO_LLAVE`):

```bash
cd backend
npm run respaldo:cifrar -- <respaldo.sql> --llave <ruta\llave_respaldos.txt> [--crear-llave]
npm run respaldo:descifrar -- <respaldo.sql.enc> --llave <ruta\llave_respaldos.txt> --salida <destino.sql>
```

Borre el `.sql` en claro después de cifrarlo. Guarde las llaves **fuera** de la carpeta de respaldos y del repositorio (de preferencia en un medio externo o en un gestor de contraseñas). Si se pierde la llave, el respaldo no se puede recuperar.

## Notas para producción

- Usa una instancia de MySQL administrada (o al menos con backups automáticos) y credenciales dedicadas con privilegios mínimos (el usuario solo necesita `CREATE`/`ALTER` la primera vez para preparar el esquema; después basta con `SELECT`/`INSERT`/`UPDATE`/`DELETE`).
- Define `JWT_SECRET` con un valor largo y aleatorio.
