#!/bin/bash
# Despliegue del Sistema DIF en el VPS (usuario deploy). Plantilla versionada:
# cópiela a ~/dif-deploy.sh, ajuste las variables de abajo y ejecútela con
#   ~/dif-deploy.sh
#
# Qué hace, en orden (si un paso falla, se detiene y no sigue):
#   1. Verifica que el VPS no tenga cambios sin commit (el código se edita en la
#      laptop y llega por Git; nunca se edita en el servidor).
#   2. Respalda la base y los archivos (~/dif-backup.sh) ANTES de tocar nada.
#   3. Trae la rama dif-despliegue solo si avanza en línea recta (--ff-only).
#   4. Instala las dependencias exactas del package-lock (npm ci).
#   5. Compila el frontend y lo publica en la carpeta que sirve Nginx.
#   6. Reinicia la API y espera a que /api/health responda.
# Si la API no levanta, imprime cómo volver a la versión anterior.
set -euo pipefail

# ---- Ajuste estas variables a su servidor ----
REPO="${REPO:-/home/deploy/dif-sistema}"
RAMA="${RAMA:-dif-despliegue}"
# Carpeta que sirve Nginx (directiva root). Si Nginx apunta directo a
# $REPO/frontend/dist, deje WEB_ROOT vacío y no se copia nada.
WEB_ROOT="${WEB_ROOT:-}"
# Comando que reinicia la API: PM2 o systemd, según cómo la instaló.
REINICIAR_API="${REINICIAR_API:-pm2 restart dif-api}"
URL_SALUD="${URL_SALUD:-http://127.0.0.1:4000/api/health}"
RESPALDO="${RESPALDO:-/home/deploy/dif-backup.sh}"
# ----------------------------------------------

cd "$REPO"

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "[deploy] El VPS tiene cambios sin commit. Revíselos con 'git status' antes de desplegar." >&2
  exit 1
fi

echo "[deploy] 1/5 Respaldo previo"
"$RESPALDO"

echo "[deploy] 2/5 Código de origin/$RAMA"
ANTES=$(git rev-parse --short HEAD)
git fetch --quiet origin "$RAMA"
git merge --ff-only "origin/$RAMA"
DESPUES=$(git rev-parse --short HEAD)
echo "[deploy]     $ANTES -> $DESPUES"

echo "[deploy] 3/5 Dependencias (npm ci)"
npm ci --prefix backend --omit=dev --no-audit --no-fund
npm ci --prefix frontend --no-audit --no-fund

echo "[deploy] 4/5 Build del frontend"
npm run build --prefix frontend
if [ -n "$WEB_ROOT" ]; then
  # --delete quita los bundles viejos; el index.html nuevo apunta a los nuevos.
  rsync -a --delete frontend/dist/ "$WEB_ROOT"/
fi

echo "[deploy] 5/5 Reinicio de la API"
$REINICIAR_API
for _ in $(seq 1 30); do
  if curl -fsS "$URL_SALUD" >/dev/null 2>&1; then
    echo "[deploy] Listo: $DESPUES en línea ($(curl -fsS "$URL_SALUD"))"
    exit 0
  fi
  sleep 2
done

echo "[deploy] La API no respondió en 60 s. Revise el log (pm2 logs / journalctl)." >&2
echo "[deploy] Para volver a la versión anterior:" >&2
echo "         cd $REPO && git reset --hard $ANTES && ~/dif-deploy.sh" >&2
exit 1
