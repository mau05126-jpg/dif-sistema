#!/bin/bash
# Respaldo cifrado de la base MySQL y de los archivos (documentos y reportes).
# Plantilla versionada: cópiela a ~/dif-backup.sh. Programada en cron:
#   0 2 * * * /home/deploy/dif-backup.sh >> /home/deploy/respaldo.log 2>&1
#
# - El volcado y el tar se cifran con AES-256 (openssl, clave en PASS_FILE).
# - Se escriben primero a un temporal y solo se renombran a .enc si todo salió
#   bien: un respaldo interrumpido nunca deja un .enc incompleto.
# - La contraseña de MySQL pasa por MYSQL_PWD dentro del contenedor, no en la
#   línea de comandos (no aparece en la lista de procesos ni genera advertencia).
# - Se conservan 14 días. PASS_FILE y CIFRADO_LLAVE deben guardarse también FUERA
#   del servidor: sin ellas los respaldos no sirven.
set -euo pipefail

REPO="${REPO:-/home/deploy/dif-sistema}"
DATOS="${DATOS:-/home/deploy/dif-datos}"      # DOCUMENTOS_DIR y REPORTES_DIR viven aquí
DEST="${DEST:-/home/deploy/respaldos}"
PASS_FILE="${PASS_FILE:-/home/deploy/.respaldo_pass}"
DIAS="${DIAS:-14}"

umask 077
FECHA=$(date +%F-%H%M)
TMP_DB="$DEST/.tmp-db-$FECHA"
TMP_ST="$DEST/.tmp-storage-$FECHA"
trap 'rm -f "$TMP_DB" "$TMP_ST"' EXIT
mkdir -p "$DEST"

cd "$REPO"
docker compose exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --triggers --routines dif_sistema' \
  | gzip | openssl enc -aes-256-cbc -pbkdf2 -salt -pass file:"$PASS_FILE" -out "$TMP_DB"
tar -czf - -C "$DATOS" . | openssl enc -aes-256-cbc -pbkdf2 -salt -pass file:"$PASS_FILE" -out "$TMP_ST"

mv "$TMP_DB" "$DEST/db-$FECHA.sql.gz.enc"
mv "$TMP_ST" "$DEST/storage-$FECHA.tar.gz.enc"
find "$DEST" -name '*.enc' -mtime +"$DIAS" -delete
echo "[respaldo] $(date '+%F %T') OK: db-$FECHA y storage-$FECHA"
