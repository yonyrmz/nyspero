#!/usr/bin/env bash
# Backup de la instancia de Nyspero en Dokploy: pg_dump del servicio `db` y copia del
# volumen `nyspero-data` (donde vive /data/secret si SECRET no se definio en la UI).
# Ejecutar en el servidor, por cron o por un scheduled job de Dokploy:
#   COMPOSE_FILE=/etc/dokploy/compose/<app>/docker-compose.dokploy.yml \
#     COMPOSE_PROJECT=<proyecto-dokploy> BACKUP_DIR=/var/backups/nyspero \
#     ./scripts/backup-nyspero.sh
# No guarda contrasenas: pg_dump usa la autenticacion local del contenedor `db`.
set -euo pipefail
umask 077

COMPOSE_FILE="${COMPOSE_FILE:-$(cd "$(dirname "$0")/.." && pwd)/docker-compose.dokploy.yml}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/nyspero}"
KEEP_DAYS="${KEEP_DAYS:-7}"
IMAGE_DATA_COPY="${IMAGE_DATA_COPY:-alpine:3.21}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_DIR/$STAMP"

# Dokploy escribe un .env junto al compose; sin el --env-file fallarian las variables :?.
ENV_ARG=()
if [ -f "$(dirname "$COMPOSE_FILE")/.env" ]; then
  ENV_ARG=(--env-file "$(dirname "$COMPOSE_FILE")/.env")
fi

compose() {
  if [ -n "$COMPOSE_PROJECT" ]; then
    docker compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" "${ENV_ARG[@]}" "$@"
  else
    docker compose -f "$COMPOSE_FILE" "${ENV_ARG[@]}" "$@"
  fi
}

[ -f "$COMPOSE_FILE" ] || { echo "No existe $COMPOSE_FILE" >&2; exit 1; }
mkdir -p "$DEST"

# 1. Dump logico de la base (formato custom para pg_restore).
compose exec -T db pg_dump -U nyspero -d nyspero --format=custom --no-owner --no-privileges \
  > "$DEST/nyspero-db.dump"

# 2. Copia del volumen de datos de la app. Se toma el nombre real del volumen del
#    contenedor en ejecucion, porque Dokploy prefija los volumenes con el proyecto.
APP_CONTAINER="$(compose ps -q nyspero)"
[ -n "$APP_CONTAINER" ] || { echo "El servicio nyspero no esta corriendo" >&2; exit 1; }
DATA_VOLUME="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$APP_CONTAINER")"
[ -n "$DATA_VOLUME" ] || { echo "No se encontro el volumen montado en /data" >&2; exit 1; }
docker run --rm -v "$DATA_VOLUME:/data:ro" -v "$DEST:/backup" "$IMAGE_DATA_COPY" \
  tar czf /backup/nyspero-data.tar.gz -C /data .

# 3. Retencion simple de backups viejos.
if [ "$KEEP_DAYS" -gt 0 ] 2>/dev/null; then
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP_DAYS" -exec rm -rf {} +
fi

echo "Backup listo en $DEST"
