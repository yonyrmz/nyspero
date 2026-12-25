# Despliegue en Dokploy (Ubuntu Server)

Destino de producción de Nyspero: Dokploy instalado en un Ubuntu Server, detrás del túnel Cloudflare ya configurado para `nyspero.com.ar` y `*.nyspero.com.ar`.

## 1. Proyecto en Dokploy

1. Crear un proyecto `nyspero` y una aplicación de tipo **Docker Compose** apuntando a `https://github.com/yonyrmz/nyspero`, rama `main`, archivo `docker-compose.yml`.
2. Dokploy guarda las variables de entorno de la UI en un `.env` junto al compose (ver `.env.example`). Cargar como mínimo:
   - `APP_URL=https://nyspero.com.ar`, `APP_DOMAIN=nyspero.com.ar`, `TRUST_PROXY=true`.
   - `POSTGRES_PASSWORD` y `SECRET` (32+ caracteres; si se deja vacío se genera y se guarda en el volumen `nyspero-data`).
   - `RESEND_API_KEY`, `EMAIL_FROM=nyspero@send.nyspero.com.ar`.
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID=93a1f5c18bd65adba80fab5d87ec51c4`, `CF_FALLBACK_HOSTNAME=fallback.nyspero.com.ar`.
   - `MERCADOPAGO_ACCESS_TOKEN` (fallback) y `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` cuando corresponda.
3. Volúmenes: `nyspero-data` (`/data`, secreto de sesión) y `nyspero-db-data` (PostgreSQL 18). No publicar el puerto de la base: solo la red interna de Compose.
4. Para exponer el servicio por Traefik/Domains de Dokploy, añadir la red externa `dokploy-network` al servicio `nyspero` (según la guía de Docker Compose de Dokploy) y configurar el dominio en la pestaña **Domains** o con etiquetas Traefik. El contenedor escucha en `:3000` y el `HEALTHCHECK` del Dockerfile consulta `/api/health`.

## 2. Cloudflare Tunnel

El túnel `5433c9c3-...cfargotunnel.com` ya recibe el apex y el wildcard. Para que también funcionen los dominios propios de los comercios, su ingress debe incluir una regla comodín:

```yaml
ingress:
  - hostname: "*"
    service: http://nyspero:3000 # o http://localhost:3000 si cloudflared corre en el host
  - service: http_status:404
```

`fallback.nyspero.com.ar` se registra como CNAME proxied al túnel y se designa **Fallback Origin** en Custom Hostnames (SSL for SaaS). Hoy `nyspero.com.ar` devuelve 530 porque el origen del túnel está apagado: al desplegar el servicio en Dokploy y reconectar el túnel, el 530 desaparece.

Los dominios propios se crean con la API de Custom Hostnames y validación DCV por TXT; el panel muestra el estado real del certificado. La zona está en plan Free: el estándar con CNAME funciona, el _Apex Proxying_ requiere Enterprise (ofrecer `turnos.comercio.com.ar` o CNAME flattening).

## 3. Operación

- Cada push a `main` dispara el CI (lint, typecheck, tests, build) y luego se redeploya desde Dokploy.
- `DATABASE_URL` la arma el compose contra el servicio `db`; las migraciones Drizzle corren antes del primer arranque con `npm run db:generate`/el mecanismo de migración del server.
- Backups diarios de `nyspero-db-data` (`pg_dump` o Restic) con restore drill documentado; `SECRET` debe preservarse entre redeploys o se invalidan las sesiones.
- Logs y métricas: `/api/health`, Sentry con `businessId` como tag, logs estructurados con `requestId` y `tenantId`.
- No tocar el despliegue de Yateré: Nyspero es un servicio separado.
