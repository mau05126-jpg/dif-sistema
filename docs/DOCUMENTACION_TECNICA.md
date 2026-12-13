# Documentación técnica

**Sistema de información para la administración, trazabilidad y seguimiento de beneficiarios del programa de Desayunos Escolares Fríos — DIF San Felipe del Progreso**

Rama de referencia: `dif-despliegue` · Producción: https://desayunosdif-sfp.tech

---

## 1. Arquitectura

```
Navegador (React 18 + Vite)
   │  HTTPS (Let's Encrypt) · JWT en Authorization: Bearer
   ▼
Nginx (VPS)  ── /        → frontend/dist (archivos estáticos)
             └─ /api/    → 127.0.0.1:4000
                              │
                              ▼
                     API Node.js 22 + Express 4
                       ├─ MySQL 8.4 (Docker, solo 127.0.0.1:3306)
                       ├─ DOCUMENTOS_DIR  (PDF/imagenes de expedientes)
                       ├─ REPORTES_DIR    (PDF/XLSX emitidos)
                       └─ .cache/tesseract (idioma español del OCR)
```

| Capa | Tecnología | Carpeta |
|---|---|---|
| Frontend | React 18, React Router 6, Tailwind 3, Axios, Vite 5 | `frontend/` |
| Backend | Node.js 22, Express 4, mysql2, helmet, express-rate-limit, multer | `backend/src/` |
| Base de datos | MySQL 8.4 en Docker (`docker-compose.yml`) | — |
| Documentos | pdfkit (PDF), exceljs (XLSX), pdf-parse + Tesseract.js (OCR) | `backend/src/services/` |
| Pruebas | `node:test` contra la API en vivo | `backend/tests/` |

**Frontend.** Cada pantalla se descarga solo al visitarla (`React.lazy` en `frontend/src/App.jsx`); el paquete inicial pesa ~242 KB (80 KB comprimido). La URL de la API sale de `VITE_API_URL` o, por omisión, `/api` en el mismo dominio (`frontend/src/api/client.js`).

**Backend.** `backend/src/server.js` monta las rutas bajo `/api`. Al arrancar, `backend/src/db/database.js` crea o migra el esquema de forma idempotente (`CREATE TABLE IF NOT EXISTS` y `asegurarColumna`), y `services/ocrPdf.js` deja en caché el idioma del OCR.

## 2. Módulos y API

| Módulo | Prefijo | Lectura | Escritura |
|---|---|---|---|
| Autenticación | `/api/auth` | — | `login` (público), `cambiar-password` |
| Tablero | `/api/dashboard/stats` | todos | — |
| Beneficiarios | `/api/beneficiarios` | todos | Admin, Operador |
| Registro por PDF / manual | `/api/beneficiarios/registro-pdf`, `/registro-manual` | — | Admin, Operador |
| Búsqueda Avanzada | `/api/beneficiarios/busqueda` | todos | — |
| Escuelas (CCT y ruta) | `/api/escuelas` | todos | Admin, Operador (eliminar: Admin) |
| Documentos | `/api/documentos`, `/:cct/documentos`, `/:id/documentos` | todos | Admin, Operador |
| Casos | `/api/casos` | todos | Admin, Operador |
| Reportes oficiales | `/api/reportes` | todos (emitir incluido) | — |
| Exportaciones | `POST …/exportar` | todos | — |
| Auditoría | `/api/auditoria` | Admin | — |
| Usuarios | `/api/usuarios` | Admin | Admin |
| Carga de entregas | `/api/admin/entregas` | Admin | Admin |
| Carga de padrón | `/api/admin/carga-padron` | Admin, solo con `ENABLE_TEST_IMPORT=true` | Admin |

El control de acceso se aplica en el backend (`middleware/requireRole.js`); el frontend solo oculta botones y menús (`frontend/src/utils/roles.js`).

## 3. Base de datos

Nueve tablas (MySQL 8.4, `utf8mb4`):

| Tabla | Contenido |
|---|---|
| `usuarios` | Cuentas: rol (`admin`, `operador`, `consultor`), hash bcrypt (costo 12), `activo`, `sesion_version`, `debe_cambiar_password` |
| `escuelas` | Catálogo de planteles por CCT: nombre, localidad, **ruta**, nivel, turno, sostenimiento, marginación |
| `beneficiarios` | Alumnos: datos personales, escuela, grado, grupo, peso, talla, tutor, `estado_registro`, `activo` |
| `casos` / `notas_caso` | Seguimiento de casos y sus notas |
| `documentos` | Metadatos de archivos: categoría, ciclo escolar, SHA-256, tamaño, autor |
| `reportes_emitidos` | Folio, tipo, formato, ciclo, periodo, SHA-256, filas, autor |
| `auditoria` | Bitácora inmutable encadenada con SHA-256 |
| `auditoria_cadena` | Último hash de la cadena (una fila) |

**Estado de registro** (`services/estadoRegistro.js`): `preregistro` → `registro_completo` (todos los datos del formato) → `documentacion_entregada` (además tiene Expediente Integral del ciclo vigente); `baja` para inactivos.

**Ciclo escolar**: formato `AAAA-AAAA`, inicia en agosto (`backend/src/utils/cicloEscolar.js` y `frontend/src/utils/cicloEscolar.js`). Se admiten el vigente y dos históricos para expedientes rezagados.

## 4. Seguridad

### Autenticación y sesión
- Contraseñas con bcrypt (costo 12); mínimo 10 caracteres, letras y números (`utils/contrasenas.js`).
- JWT de 8 horas. En cada petición se vuelve a leer la cuenta: una cuenta desactivada o con `sesion_version` distinta pierde el acceso al instante (cambio de contraseña, de rol o restablecimiento).
- Contraseña temporal obligatoria al crear o restablecer una cuenta: hasta cambiarla solo se permite `/auth/me` y `/auth/cambiar-password`.
- Límite de 10 intentos fallidos de inicio de sesión por IP cada 15 minutos (requiere `TRUST_PROXY=1` detrás de Nginx).
- En producción (`NODE_ENV=production`) no se crean cuentas de demostración y se exige `ADMIN_PASSWORD` propia.

### Cifrado en reposo
- CURP del alumno, nombre, CURP y teléfono del tutor se guardan con **AES-256-GCM** (IV aleatorio por valor) — `utils/cifrado.js`.
- La búsqueda por CURP usa un índice **HMAC-SHA-256** (`curp_hash`), no la CURP en claro.
- Ambas subllaves se derivan con HKDF de `CIFRADO_LLAVE` (64 hex). **Si la llave se pierde, esos datos no se recuperan**; se respalda fuera del servidor.
- Los archivos de expedientes y reportes se guardan en disco sin cifrar; los protege que las carpetas no se sirven estáticas y solo salen por la API con sesión.

### Cabeceras y red (producción)
- HTTPS con redirección desde `http://` y desde la IP; TLS 1.0/1.1 rechazados.
- HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y CSP activa (ver `deploy/nginx-dif.conf.example`).
- Firewall: solo 22, 80 y 443. La API (4000) y MySQL (3306) escuchan solo en local.

## 5. Bitácora de auditoría (SHA-256 encadenado)

`services/auditoria.js` registra cada alta, edición, baja, reactivación, eliminación y carga **dentro de la misma transacción** que el cambio: si el cambio se revierte, el evento también.

```
hash = SHA-256( JSON[ hash_anterior, usuario_id, accion, tabla, registro_id, ip, detalles, fecha ] )
```

- El último hash vive en `auditoria_cadena` y se bloquea con `SELECT … FOR UPDATE`, así que dos operaciones simultáneas se encadenan en orden.
- Los triggers `trg_auditoria_sin_update` y `trg_auditoria_sin_delete` impiden modificar o borrar eventos (`backend/src/db/auditoriaInmutable.sql`, se instalan con `npm run db:auditoria`).
- Los campos cifrados no se copian a la bitácora (`[dato protegido]`); el texto libre de los casos se guarda solo como SHA-256.
- `GET /api/auditoria/verificar` recalcula toda la cadena e indica el primer evento roto, si lo hay.
- La **Actividad Reciente** del tablero (`dashboardController.js`) lee los últimos 8 eventos y el conteo del día. Al navegador solo llega un resumen (fecha, acción, tipo, referencia, autor y enlace), nunca la IP, los hashes ni los cambios campo por campo. Los eventos de `usuarios` solo los recibe el Administrador. El frontend la refresca cada minuto mientras la pestaña está visible.

## 6. Reportes y exportaciones

Todo archivo que sale del sistema pasa por `emitir()` (`services/emisionReportes.js`), en una transacción:

1. Inserta la fila en `reportes_emitidos` y arma el folio `PREFIJO-AÑO-id` (p. ej. `REP-PAD-2026-00098`).
2. Genera el archivo: PDF con **pdfkit** o XLSX con **exceljs** (`services/archivoReporte.js`).
3. Lo guarda en `REPORTES_DIR`, calcula su **SHA-256** y lo registra.
4. Registra el evento en la auditoría (incluye el SHA-256).

Al volver a descargarlo desde el histórico, el servidor recalcula el SHA-256 y responde **409** si el archivo fue alterado o **410** si ya no existe.

| Reporte | Ref | Ciclo/periodo |
|---|---|---|
| Padrón por plantel | REP-PAD-01 | Sí (avance del expediente) |
| Matrícula por grado | REP-GRD-02 | No (corte vigente) |
| Somatometría (IMC) | REP-NUT-03 | No |
| Cobertura por localidad | REP-LOC-04 | No |
| Matrícula por turno | REP-TUR-05 | Sí |
| Cobertura por ruta | REP-RUT-06 | Sí |
| Actividad del periodo | REP-ACT-07 | Sí (por omisión, ciclo completo) |

Listados nominales exportables: `LST-BEN-01` (Beneficiarios), `LST-BUS-02` (Búsqueda Avanzada), `LST-ESC-03` (Escuelas), `LST-ALU-04` (alumnos por plantel). Tope de 20 000 filas por exportación.

**Limitación conocida:** la matrícula siempre es el corte vigente; el sistema no guarda una foto del padrón por ciclo. Un ciclo histórico cambia el avance del expediente, no la matrícula (el reporte lo indica en sus notas).

## 7. Despliegue

Producción en un VPS con Nginx, la API Node.js y MySQL en Docker. Archivos de referencia en `deploy/`:

| Archivo | Uso |
|---|---|
| `deploy/dif-deploy.sh` | Respaldo previo, `git merge --ff-only`, `npm ci`, `vite build`, reinicio de la API y verificación de `/api/health` |
| `deploy/dif-backup.sh` | Respaldo diario cifrado de MySQL y de los archivos; 14 días de retención |
| `deploy/nginx-dif.conf.example` | HTTPS, redirecciones, cabeceras de seguridad, CSP y proxy de `/api` |

**Flujo de trabajo:** se programa y se prueba en la laptop → commit y push a `dif-despliegue` → en el VPS `~/dif-deploy.sh`. El código nunca se edita en el servidor.

### Variables de entorno (`backend/.env`)

| Variable | Producción |
|---|---|
| `NODE_ENV` | `production` (obligatorio) |
| `JWT_SECRET` | 32+ caracteres aleatorios (la API no arranca sin él) |
| `CIFRADO_LLAVE` | 64 hex; respaldada fuera del servidor |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Primera cuenta de administrador |
| `MYSQL_*` | Usuario `dif_app` de privilegios mínimos, nunca root |
| `TRUST_PROXY` | `1` detrás de Nginx |
| `DOCUMENTOS_DIR`, `REPORTES_DIR` | Fuera de la carpeta del código |
| `CORS_ORIGIN` | Vacío si frontend y API comparten dominio |

### Respaldos
- Diarios a las 2:00 (cron), cifrados con AES-256; la clave está en `~/.respaldo_pass`.
- Copia fuera del servidor con `scp` a un medio del DIF.
- La clave de respaldos y `CIFRADO_LLAVE` se guardan aparte, en un gestor de contraseñas.

## 8. Pruebas

`npm test` (en `backend/`, con la API corriendo) ejecuta 184 pruebas en vivo contra la API y MySQL. Escriben solo datos sintéticos (CCT `15XQA…`, CURP `XXQ…`) y los borran al terminar.

| Archivo | Cubre |
|---|---|
| `00-unidad` | Ciclo, periodo, cifrado, PDF/XLSX, respaldo cifrado |
| `01-septiembre` … `03-noviembre` | Funcionalidad por mes del cronograma |
| `04-cierre`, `09-cierre-oct-nov` | Cierre de octubre y noviembre (ruta, ficha, paginación, exportaciones) |
| `05-seguridad` | Matriz de roles contra rutas, tokens manipulados, contraseña temporal y revocación de sesión, bloqueo de login, archivos con contenido falso, zona horaria |
| `06-entregas`, `07-casos`, `08-ocr` | Carga de entregas, casos con auditoría, OCR |
| `10-diciembre` | Actividad reciente del tablero: resumen seguro y visibilidad por rol |

Pruebas opcionales: `QA_OCR_REAL=1` (OCR real con Tesseract) y `QA_PROBAR_BLOQUEO=1` (bloqueo de login, deja el login bloqueado 15 minutos).

## 9. Dependencias con avisos de seguridad pendientes

| Paquete | Riesgo | Situación |
|---|---|---|
| `exceljs` (vía `unzipper`, `uuid`, `archiver`) | 2 altas, 6 moderadas | Sin versión corregida compatible. `unzipper` afecta a la extracción de ZIP a disco; el sistema solo lee XLSX en memoria y solo el Administrador puede subirlos. |
| `react-router-dom` 6.x | 1 alta, 1 moderada | La corrección está en la v7 (cambio mayor). El sistema solo navega a rutas internas y no usa SSR. Migración planeada. |
