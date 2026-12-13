# Manual de usuario

**Sistema DIF Escolar — Desayunos Escolares Fríos, San Felipe del Progreso**

Dirección del sistema: **https://desayunosdif-sfp.tech**

---

## 1. Roles y permisos

Cada cuenta tiene un rol. El sistema aplica los permisos en el servidor: aunque alguien intente entrar a una pantalla que no le corresponde, la operación se rechaza.

| Puede… | Administrador | Operador | Consultor |
|---|:---:|:---:|:---:|
| Ver tablero, beneficiarios, escuelas, expedientes y casos | ✅ | ✅ | ✅ |
| Búsqueda Avanzada y exportar listados (PDF / Excel) | ✅ | ✅ | ✅ |
| Emitir y descargar Reportes Oficiales | ✅ | ✅ | ✅ |
| Registrar y editar beneficiarios, Registro por PDF | ✅ | ✅ | — |
| Subir y eliminar documentos | ✅ | ✅ | — |
| Dar de alta y editar planteles (CCT y ruta) | ✅ | ✅ | — |
| Eliminar planteles | ✅ | — | — |
| Crear y dar seguimiento a casos | ✅ | ✅ | — |
| Auditoría y Seguridad, Usuarios y Roles, Cargar Entregas | ✅ | — | — |

El menú lateral solo muestra las opciones que corresponden a su rol.

## 2. Entrar al sistema

1. Abra https://desayunosdif-sfp.tech e ingrese su correo y contraseña.
2. **Primera vez o contraseña restablecida:** el sistema le pedirá cambiarla antes de continuar. La nueva contraseña debe tener **al menos 10 caracteres y combinar letras y números**.
3. La sesión dura 8 horas. Use **Cerrar Sesión** al terminar, sobre todo en equipos compartidos.
4. Tras 10 intentos fallidos, el inicio de sesión se bloquea 15 minutos.

Para cambiar su contraseña en cualquier momento, use el ícono de llave junto a su nombre, arriba a la derecha.

## 3. Tablero (Dashboard Principal)

Muestra el total de beneficiarios activos, las escuelas atendidas, las altas del mes, los expedientes pendientes y el avance del padrón por **estado de registro**:

- **Preregistro:** el alumno viene del padrón y le faltan datos de la ficha.
- **Registro completo:** la ficha tiene todos los datos.
- **Documentación entregada:** además tiene su Expediente Integral del ciclo vigente.

**Actividad Reciente:** los últimos 8 movimientos del sistema (altas y ediciones de beneficiarios, documentos subidos, reportes y listados emitidos, cargas de entregas y casos), con quién los hizo y a qué hora, más el total de movimientos del día. Cada fila lleva al registro correspondiente. La tabla se actualiza sola cada minuto. Los movimientos de cuentas de usuario solo los ve el Administrador, que además tiene el botón **Ver Historial Completo** (Auditoría y Seguridad).

## 4. Escuelas y CCT

- **Consultar:** busque por CCT, nombre, localidad o ruta, y filtre por nivel, turno, sostenimiento o ruta (incluida la opción "sin ruta").
- **Alta o edición de plantel** (Administrador y Operador): capture CCT, nombre, localidad, **ruta de distribución**, nivel y turno. La ruta no viene en el padrón del DIFEM: se captura aquí y se usa en filtros y reportes.
- **Alumnos del plantel:** lista nominal con el avance del expediente; se exporta a PDF o Excel.
- **Documentos del plantel:** comprobantes de recepción de raciones, actas CEAP y fotografías.
- **Exportar:** botones PDF / Excel del catálogo, con los filtros aplicados.

## 5. Beneficiarios

### Listado
Busque por nombre, CCT, escuela o **CURP completa**, y filtre por plantel, grado, estatus (activos o bajas) y estado de registro. El listado se pagina; las exportaciones PDF / Excel incluyen todos los resultados del filtro.

### Registrar o editar (Administrador y Operador)
- **Nuevo Beneficiario** o **Editar**: abre la ficha completa con CURP, plantel (CCT), grado, grupo, turno, peso, talla, domicilio y datos completos del tutor.
- **Registro por PDF**: suba el formato escaneado o digital. El sistema lee los datos (con OCR si es una imagen), marca los campos dudosos para que los revise y, al guardar, archiva el PDF en el expediente. Un PDF escaneado puede tardar entre 10 y 60 segundos.
- La CURP no se puede repetir: si ya existe, el sistema lo indica.

### Expediente del alumno
Muestra la ficha, los documentos (con visor integrado), los casos y el estado de registro. Desde aquí se suben documentos y se abre un **Nuevo Caso**.

## 6. Búsqueda Avanzada

Combine filtros de plantel, nivel, turno, **localidad**, **ruta**, grados, estatus, estado de registro, expediente (con o sin), rango de peso y talla, y ciclo escolar. Los resultados se exportan a PDF o Excel con los filtros impresos en el documento.

## 7. Casos

Seguimiento de apoyos por alumno: tipo de apoyo, prioridad, responsable, estado (abierto, en proceso, cerrado) y notas. Cada cambio queda en la bitácora de auditoría. El Consultor los ve en modo de solo lectura.

## 8. Reportes Oficiales

1. Elija el **ciclo escolar** (el vigente o uno de los dos anteriores) y, si lo necesita, un **periodo** (fecha de inicio y fin).
2. En el reporte deseado, use **Vista previa** para revisar los datos, o emita el archivo en **PDF** o **Excel**.
3. Cada archivo recibe un **folio** (p. ej. `REP-RUT-2026-00105`) y un **sello SHA-256**, y queda en el **histórico** con su autor y fecha.

| Reporte | Contenido |
|---|---|
| REP-PAD-01 | Padrón por plantel: alumnos, CURP capturada, expedientes |
| REP-GRD-02 | Matrícula por grado y sexo |
| REP-NUT-03 | Somatometría: clasificación por IMC |
| REP-LOC-04 | Cobertura por localidad |
| REP-TUR-05 | Matrícula por turno |
| REP-RUT-06 | Cobertura por ruta de distribución |
| REP-ACT-07 | Actividad del periodo: altas, expedientes, evidencias y bajas |

**Nota:** la matrícula siempre corresponde al padrón actual. Al elegir un ciclo anterior cambia el avance de los expedientes de ese ciclo, no el número de alumnos.

## 9. Verificar la integridad de un reporte

- **Desde el sistema:** al descargar un reporte del histórico, el servidor recalcula su SHA-256. Si el archivo fue modificado después de emitirse, la descarga se rechaza con un aviso.
- **Por su cuenta:** en el histórico, copie el sello SHA-256 del reporte (clic sobre el sello). Después, en Windows PowerShell:
  ```powershell
  Get-FileHash .\REP-PAD-2026-00098.pdf -Algorithm SHA256
  ```
  Si el valor coincide con el copiado, el archivo es exactamente el que emitió el sistema.

## 10. Funciones del Administrador

### Usuarios y Roles
- **Crear cuenta:** nombre, cargo, correo y rol. El sistema genera una **contraseña temporal**; entréguela por un medio seguro. El usuario deberá cambiarla al entrar.
- **Cambiar rol, desactivar o restablecer contraseña:** cierra de inmediato las sesiones abiertas de esa cuenta.
- Las cuentas no se borran, se desactivan, para conservar su historial en la auditoría.

### Auditoría y Seguridad
- Consulta de cada alta, edición, baja, carga y emisión: quién, cuándo, desde qué IP y qué cambió. Los datos cifrados aparecen como "dato protegido".
- **Verificar integridad:** recalcula la cadena SHA-256 de toda la bitácora e indica si algún evento fue alterado o eliminado.

### Cargar Entregas
Suba el Excel de entregas del padrón. El sistema muestra una **vista previa** con altas, cambios y errores antes de aplicar; nada se guarda hasta que confirme.

## 11. Buenas prácticas

- No comparta su cuenta. Cada acción queda registrada a su nombre.
- No descargue listados con datos personales a equipos que no sean del DIF.
- Cierre la sesión al terminar.
- Si nota un dato incorrecto o un comportamiento extraño, avise al Administrador del sistema.
