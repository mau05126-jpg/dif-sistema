-- Inmutabilidad de la bitácora de auditoría (tabla `auditoria`).
-- Se ejecuta UNA vez como root, después de que la API haya creado las tablas:
--   npm run db:auditoria        (desde la raíz del repo)
-- El usuario de la aplicación (dif_app) no tiene privilegio TRIGGER ni DROP, así
-- que tampoco puede quitar estos triggers ni vaciar la tabla: solo puede insertar.
-- Es idempotente: vuelve a crear los triggers si ya existían.

DROP TRIGGER IF EXISTS trg_auditoria_sin_update;
DROP TRIGGER IF EXISTS trg_auditoria_sin_delete;

CREATE TRIGGER trg_auditoria_sin_update BEFORE UPDATE ON auditoria
FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bitácora de auditoría es inmutable: no se permite UPDATE';

CREATE TRIGGER trg_auditoria_sin_delete BEFORE DELETE ON auditoria
FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bitácora de auditoría es inmutable: no se permite DELETE';
