// Configuración sensible leída de backend/.env. Se valida al arrancar: sin un
// JWT_SECRET propio el servidor no inicia (antes había un respaldo fijo en el
// código, con el que cualquiera podía firmar tokens válidos).

export const ES_PRODUCCION = process.env.NODE_ENV === 'production';

const SECRETOS_DE_EJEMPLO = new Set(['change_this_secret_in_production', 'dev_secret_change_me']);

const secreto = process.env.JWT_SECRET || '';
if (secreto.length < 32 || SECRETOS_DE_EJEMPLO.has(secreto)) {
  console.error(
    '[dif] JWT_SECRET falta, es el valor de ejemplo o tiene menos de 32 caracteres.\n' +
      '[dif] Genere uno con: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"\n' +
      '[dif] y guárdelo en backend/.env (JWT_SECRET=...).'
  );
  process.exit(1);
}
export const JWT_SECRET = secreto;

// Llave maestra del cifrado en reposo (utils/cifrado.js): 32 bytes en hexadecimal.
// Sin ella no se pueden leer la CURP ni los datos del tutor, así que no se arranca.
const llave = (process.env.CIFRADO_LLAVE || '').trim();
if (!/^[0-9a-fA-F]{64}$/.test(llave)) {
  console.error(
    '[dif] CIFRADO_LLAVE falta o no tiene 64 caracteres hexadecimales (32 bytes).\n' +
      '[dif] Genérela UNA vez con: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"\n' +
      '[dif] y guárdela en backend/.env (CIFRADO_LLAVE=...). Respáldela aparte: si se pierde,\n' +
      '[dif] la CURP y los datos del tutor ya cifrados no se pueden recuperar.'
  );
  process.exit(1);
}
export const LLAVE_CIFRADO = Buffer.from(llave, 'hex');
