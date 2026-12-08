// Cifra y descifra respaldos de la base (mysqldump) con AES-256-GCM.
//
//   node src/scripts/respaldoCifrado.js cifrar    <respaldo.sql>     --llave <llave.txt> [--crear-llave]
//   node src/scripts/respaldoCifrado.js descifrar <respaldo.sql.enc> --llave <llave.txt> [--salida <archivo.sql>]
//
// La llave de respaldos es DISTINTA de CIFRADO_LLAVE (la de la aplicación): son 32
// bytes aleatorios en hexadecimal (64 caracteres) en un archivo de texto. Con
// --crear-llave se genera si el archivo no existe. Guárdela FUERA de la carpeta de
// respaldos (idealmente en un medio externo o gestor de contraseñas): un respaldo
// cifrado junto a su llave no está protegido.
//
// Formato del archivo .enc:  "DIFRESP1" (8 bytes) | IV (12) | cifrado | etiqueta GCM (16)
// La etiqueta autentica el contenido: un archivo alterado no se descifra.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { open, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const MAGIA = Buffer.from('DIFRESP1');
const IV = 12;
const ETIQUETA = 16;

function opcion(nombre) {
  const i = process.argv.indexOf(nombre);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function leerLlave(ruta, crear) {
  if (!ruta) throw new Error('Indique --llave <archivo>');
  if (!existsSync(ruta)) {
    if (!crear) throw new Error(`No existe la llave ${ruta} (use --crear-llave para generarla)`);
    await writeFile(ruta, `${randomBytes(32).toString('hex')}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`[respaldo] Llave nueva creada en ${ruta}`);
  }
  const hex = (await readFile(ruta, 'utf8')).trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('La llave debe ser de 64 caracteres hexadecimales');
  return Buffer.from(hex, 'hex');
}

export async function cifrarArchivo(entrada, salida, llave) {
  const iv = randomBytes(IV);
  const cifrador = createCipheriv('aes-256-gcm', llave, iv);
  const destino = createWriteStream(salida, { flags: 'wx' });
  destino.write(Buffer.concat([MAGIA, iv]));
  await pipeline(createReadStream(entrada), cifrador, destino, { end: false });
  await new Promise((ok, mal) => destino.end(cifrador.getAuthTag(), (e) => (e ? mal(e) : ok())));
}

export async function descifrarArchivo(entrada, salida, llave) {
  const { size } = await stat(entrada);
  const fd = await open(entrada, 'r');
  const cabecera = Buffer.alloc(MAGIA.length + IV);
  const etiqueta = Buffer.alloc(ETIQUETA);
  try {
    await fd.read(cabecera, 0, cabecera.length, 0);
    await fd.read(etiqueta, 0, ETIQUETA, size - ETIQUETA);
  } finally {
    await fd.close();
  }
  if (!cabecera.subarray(0, MAGIA.length).equals(MAGIA)) throw new Error('No es un respaldo cifrado del DIF (DIFRESP1)');
  const descifrador = createDecipheriv('aes-256-gcm', llave, cabecera.subarray(MAGIA.length));
  descifrador.setAuthTag(etiqueta);
  try {
    await pipeline(
      createReadStream(entrada, { start: cabecera.length, end: size - ETIQUETA - 1 }),
      descifrador,
      createWriteStream(salida, { flags: 'wx' })
    );
  } catch (err) {
    await unlink(salida).catch(() => {});
    throw new Error(`No se pudo descifrar (llave incorrecta o archivo alterado): ${err.message}`);
  }
}

async function main() {
  const [accion, archivo] = process.argv.slice(2);
  if (!['cifrar', 'descifrar'].includes(accion) || !archivo) {
    console.log('Uso: respaldoCifrado.js cifrar|descifrar <archivo> --llave <llave.txt> [--crear-llave] [--salida <archivo>]');
    process.exit(1);
  }
  const llave = await leerLlave(opcion('--llave'), process.argv.includes('--crear-llave') && accion === 'cifrar');
  if (accion === 'cifrar') {
    const salida = opcion('--salida') || `${archivo}.enc`;
    await cifrarArchivo(archivo, salida, llave);
    console.log(`[respaldo] Cifrado: ${salida}`);
  } else {
    const salida = opcion('--salida') || archivo.replace(/\.enc$/, '') + (archivo.endsWith('.enc') ? '' : '.sql');
    await descifrarArchivo(archivo, salida, llave);
    console.log(`[respaldo] Descifrado: ${salida}`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  main().catch((err) => {
    console.error(`[respaldo] ${err.message}`);
    process.exit(1);
  });
}
