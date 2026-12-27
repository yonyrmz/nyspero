# Runbook — Nyspero en Dokploy

Complemento de `docker-compose.dokploy.yml` y `docs/deploy-dokploy.md`. Destino: Dokploy v0.31.4 sobre Ubuntu Server (Docker 28.5, Docker Compose v5.8), túnel Cloudflare administrado remotamente.

## Topología

`visitante -> Cloudflare (termina SSL) -> túnel -> http://127.0.0.1:80 (dokploy-traefik, entrypoint web) -> Traefik v3 (labels del compose) -> nyspero:3000 -> db:5432`.

El túnel se configura en Cloudflare (no en `/etc/cloudflared`): `nyspero.com.ar`, `www.nyspero.com.ar`, `*.nyspero.com.ar` y `*` apuntan a `http://127.0.0.1:80`. No activar HTTPS, `tls=true` ni certresolver en Dokploy: Cloudflare ya termina SSL. Traefik conserva el `Host` original (`passHostHeader` true por defecto), que el server usa para resolver el tenant.

Compose: `nyspero` está en `dokploy-network` (externa, compartida con Traefik) y en `default` (red interna del proyecto, compartida con `db`). La `db` no publica puertos ni sale a Internet. El label `traefik.docker.network=dokploy-network` evita que Traefik elija al azar la IP de otra red.

Routers (todos `entrypoints=web`, `service=nyspero`, puerto 3000):

| Router | Regla | Prioridad |
| --- | --- | --- |
| `nyspero-apex` | ``Host(`nyspero.com.ar`)`` | 41 |
| `nyspero-www` | ``Host(`www.nyspero.com.ar`)`` | 40 |
| `nyspero-wildcard` | ``HostRegexp(`^.+\.nyspero\.com\.ar$`)`` | 35 |
| `nyspero-catchall` | ``PathPrefix(`/`)`` | 1 |

`dokploy.docker.localhost` (51) y `cloud.yatere.com.ar` (27) quedan por encima del catch-all y, en el caso del dashboard, por encima de todos los routers de Nyspero. No tocar el despliegue de Yateré.

## 1. Alta del proyecto en Dokploy

1. Aplicación de tipo **Docker Compose**, `sourceType: git`, `customGitUrl: https://github.com/yonyrmz/nyspero.git`, rama `main`, `composePath: ./docker-compose.dokploy.yml`.
2. Cargar en **Environment** (Dokploy las guarda en un `.env` junto al compose):
   - Obligatorias: `POSTGRES_PASSWORD`, `POSTGRES_PASSWORD_ADMIN`, `POSTGRES_PASSWORD_APP`. Las tres distintas; `POSTGRES_PASSWORD` es la del superuser `nyspero` del initdb y solo se aplica al crear la base. Las dos de roles van dentro de una URL: usar solo caracteres alfanuméricos.
   - `APP_URL=https://nyspero.com.ar`, `APP_DOMAIN=nyspero.com.ar`, `TRUST_PROXY=true`.
   - `SECRET` (32+ caracteres): si queda vacío se genera en `/data/secret` dentro de `nyspero-data`. Fijarlo en la UI si se gestionan secretos fuera del volumen. Opcional `JOB_SECRET` para `/api/jobs/reconcile` (si no está, usa `SECRET`).
   - Integraciones según `.env.example`: `RESEND_API_KEY`, `EMAIL_FROM`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`, `CF_FALLBACK_HOSTNAME`, `MERCADOPAGO_ACCESS_TOKEN`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `WHATSAPP_*`, `TWILIO_*`, `PUSH_*`, `WA_ME_DEFAULT`, `GOOGLE_CALENDAR_FEATURE`, `WEBHOOKS_ALLOW_PRIVATE`, `EMAIL_FOOTER`. Todas con defaults seguros (vacío = integración apagada).
3. Comprobar que la red externa existe: `docker network inspect dokploy-network` (overlay attachable, usada por `dokploy-traefik`).

## 2. Bootstrap de roles (antes del primer arranque de `nyspero`)

`apps/server/src/db/client.ts` expone `connectPostgres(url, migrateUrl)`: migra con el pool **owner** (`DATABASE_MIGRATE_URL` → `nyspero_admin`) y solo después abre el pool de runtime (`DATABASE_URL` → `nyspero_app`, `NOBYPASSRLS`). La migración `apps/server/drizzle/0042_rls.sql` crea/altera roles, hace `GRANT`, habilita y fuerza RLS y crea las políticas sobre `current_setting('app.business_id', true)`. Por eso los roles deben existir con `LOGIN` antes del primer arranque y `nyspero_admin` necesita `SUPERUSER` **temporal** para ejecutar `CREATE/ALTER ROLE` y los `GRANT` de atributos como `BYPASSRLS`.

```bash
cd <directorio del repo clonado por Dokploy>
docker compose -f docker-compose.dokploy.yml up -d db
docker compose -f docker-compose.dokploy.yml ps          # esperar healthy
docker compose -f docker-compose.dokploy.yml exec db psql -U nyspero -d nyspero
```

Dentro de `psql` (reemplazar los placeholders por los valores cargados en Dokploy):

```sql
CREATE ROLE nyspero_admin LOGIN PASSWORD '<POSTGRES_PASSWORD_ADMIN>' BYPASSRLS;
CREATE ROLE nyspero_app   LOGIN PASSWORD '<POSTGRES_PASSWORD_APP>'   NOBYPASSRLS;
ALTER DATABASE nyspero OWNER TO nyspero_admin;
ALTER SCHEMA public OWNER TO nyspero_admin;
ALTER ROLE nyspero_admin SUPERUSER;   -- TEMPORAL, solo para 0042_rls.sql
```

Luego desplegar desde Dokploy (o `docker compose -f docker-compose.dokploy.yml up -d --build`) y verificar en los logs que las migraciones, incluida `0042_rls.sql`, se aplicaron sin error. Apenas terminen:

```sql
ALTER ROLE nyspero_admin NOSUPERUSER;
SELECT rolname, rolcanlogin, rolbypassrls, rolsuper
  FROM pg_roles WHERE rolname LIKE 'nyspero%';
-- nyspero_admin: login=t, bypassrls=t, super=f
-- nyspero_app:   login=t, bypassrls=f, super=f
```

Comprobación del aislamiento (como `nyspero_app`): `SET ROLE nyspero_app; SELECT count(*) FROM businesses;` con `app.business_id` sin setear debe devolver 0. Nunca correr migraciones con `nyspero_app`.

## 3. Verificación post-deploy

```bash
# Config efectiva (con las variables ya inyectadas por Dokploy) y redes del contenedor
docker compose -f docker-compose.dokploy.yml config
docker inspect -f '{{json .NetworkSettings.Networks}}' <nyspero-1> | jq 'keys'
docker logs -f <nyspero-1>          # healthcheck de la imagen: /api/health

# Salud por Traefik (entrypoint web :80), respeta el Host original
curl -fsS -H 'Host: nyspero.com.ar' http://127.0.0.1/api/health
curl -fsS -H 'Host: www.nyspero.com.ar' http://127.0.0.1/api/health
curl -fsS -H 'Host: pelu.nyspero.com.ar' http://127.0.0.1/api/health
curl -fsS -H 'Host: turnos.comercio.com.ar' http://127.0.0.1/api/health   # catch-all

# Routers visibles en Traefik (si el dashboard está habilitado en :8080)
curl -s http://127.0.0.1:8080/api/http/routers | jq -r '.[] | "\(.name) \(.priority) \(.rule)"'

# No pisar los routers existentes
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Host: dokploy.docker.localhost' http://127.0.0.1/
curl -sS -o /dev/null -w '%{http_code}\n' -H 'Host: cloud.yatere.com.ar' http://127.0.0.1/
```

`/api/health` hace `select 1` contra la DB real: devuelve `{"ok":true,"db":"ok"}` o `503`. El `HEALTHCHECK` del `Dockerfile` consulta `http://127.0.0.1:3000/api/health` dentro del contenedor.

Job de dominios: Dokploy invoca `POST /api/jobs/reconcile` cada 15 min con el header `x-nyspero-job-key` igual a `JOB_SECRET` (o `SECRET`). No hay cron interno. Verificar manualmente:

```bash
curl -fsS -X POST -H 'Host: nyspero.com.ar' -H "x-nyspero-job-key: $JOB_SECRET" \
  http://127.0.0.1/api/jobs/reconcile
```

Sin la clave responde `401 unauthorized`; con ella devuelve el resumen de `reconcileDomains` y refresca las trusted origins.

## 4. Custom Hostnames y el error 530

- `fallback.nyspero.com.ar` debe estar como CNAME proxied al túnel y designado **Fallback Origin** en SSL for SaaS / Custom Hostnames.
- Cada dominio propio se crea por la API de Cloudflare con `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ZONE_ID`; la validación DCV es por TXT y el panel muestra el estado real del certificado. La zona es plan Free: el CNAME estándar funciona, el Apex Proxying requiere Enterprise (ofrecer subdominio o CNAME flattening).
- El `catch-all` de prioridad 1 atiende los dominios propios que llegan por la regla `*` del túnel; el job `/api/jobs/reconcile` mantiene el estado de esos dominios.
- Si vuelve `530`: el túnel está conectado pero el origen no responde. Verificar en orden: `cloudflared` activo y su ingress apuntando a `http://127.0.0.1:80`, `dokploy-traefik` arriba y escuchando `:80`, contenedor `nyspero` en `dokploy-network` con `traefik.enable=true`, y `curl -H 'Host: ...' http://127.0.0.1/api/health`. Revisar `docker logs dokploy-traefik` para descartar routers caídos por colisión de nombres/prioridades.

## 5. Backups y restore drill

`scripts/backup-nyspero.sh` genera `<BACKUP_DIR>/<timestamp>/nyspero-db.dump` (pg_dump custom) y `nyspero-data.tar.gz` (el `SECRET` si vive en el volumen). Variables: `COMPOSE_FILE`, `COMPOSE_PROJECT`, `BACKUP_DIR`, `KEEP_DAYS`, `IMAGE_DATA_COPY`.

```bash
chmod +x scripts/backup-nyspero.sh
COMPOSE_FILE=/etc/dokploy/compose/<app>/docker-compose.dokploy.yml \
COMPOSE_PROJECT=<proyecto-dokploy> BACKUP_DIR=/var/backups/nyspero \
  ./scripts/backup-nyspero.sh
# Cron diario sugerido: 15 3 * * * <comando anterior>
```

Restore drill (en un entorno de prueba, con el stack detenido o sobre un proyecto nuevo):

1. Recrear el cluster con el mismo `POSTGRES_PASSWORD` y repetir el bootstrap de roles del paso 2, porque `pg_dump` de una sola base no incluye los roles (son objetos de cluster).
2. Restaurar la base: `docker compose -f docker-compose.dokploy.yml exec -T db pg_restore -U nyspero -d nyspero --clean --if-exists --no-owner --no-privileges < backup/nyspero-db.dump`.
3. Restaurar `/data`: `docker run --rm -v <proyecto>_nyspero-data:/data -v "$PWD/backup":/backup alpine:3.21 tar xzf /backup/nyspero-data.tar.gz -C /data`.
4. Verificar `/api/health`, login, una reserva pública y el aislamiento entre dos tenants. Registrar fecha, duración y resultado del drill.

## 6. Rotación de `SECRET` y `JOB_SECRET`

`SECRET` firma las sesiones: cambiarlo invalida todas las sesiones activas. Si se generó automáticamente, está en `/data/secret` del volumen `nyspero-data` y debe preservarse entre redeploys. Para rotarlo: definir el nuevo valor en la UI de Dokploy, redesplegar y avisar que todos vuelven a loguearse. Si se usa `JOB_SECRET`, rotarlo también actualiza la clave del `x-nyspero-job-key` en el job programado de Dokploy. Nunca commitear estos valores ni las tres contraseñas de PostgreSQL.

## 7. Checklist de salida

- [ ] `https://nyspero.com.ar`, `https://www.nyspero.com.ar`, un subdominio `*.nyspero.com.ar` y un dominio propio responden 200 con certificado válido de Cloudflare.
- [ ] `curl -H 'Host: ...' http://127.0.0.1/api/health` responde `{"ok":true,"db":"ok"}` para los cuatro hosts; el `HEALTHCHECK` del contenedor está healthy.
- [ ] `dokploy.docker.localhost` y `cloud.yatere.com.ar` siguen yendo a sus routers originales.
- [ ] Login, reserva pública, aislamiento A/B por RLS, webhook de Mercado Pago (firma HMAC-SHA256 e idempotencia) y `POST /api/jobs/reconcile` verificado.
- [ ] Roles: `nyspero_admin` con `BYPASSRLS` y sin `SUPERUSER`; `nyspero_app` con `NOBYPASSRLS`.
- [ ] Backup diario activo y restore drill documentado.
