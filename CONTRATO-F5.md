# Contrato F5 — Deploy Dokploy, operación y E2E

**Orden:** F4 cerrada y pusheada (`f72ea39`), 293 tests verdes. **Modelo ejecutor:** `opencode-go/hy4-flash`. Sin emojis, es-AR, ARS.

## Contexto
- Deploy destino: Dokploy instalado en Ubuntu Server, detrás del Cloudflare Tunnel `5433c9c3-2fda-482c-99a6-ed6d0992c690.cfargotunnel.com`.
- DNS: `nyspero.com.ar`, `www`, `*.nyspero.com.ar` → túnel; `send.nyspero.com.ar` con SPF/DKIM de Resend. Hoy `nyspero.com.ar` da 530 (origen apagado).
- Guía existente: `docs/deploy-dokploy.md`.
- No hay máquina Ubuntu conectada a esta sesión (`tools.machine.list` vacío): el deploy real requiere acceso SSH o API de Dokploy que debe dar el usuario.

## Alcance preparatorio (lo que se construye ahora)
1. **Compose para Dokploy:** `docker-compose.dokploy.yml` derivado del compose actual, con red externa `dokploy-network` en el servicio `nyspero`, volúmenes `nyspero-data`/`nyspero-db-data`, `DATABASE_URL` con rol `nyspero_app` y `DATABASE_MIGRATE_URL` con `nyspero_admin` (según 0042), `TRUST_PROXY=true`, `APP_URL`/`APP_DOMAIN`, `SECRET`, y todas las variables de integración documentadas en `.env.example`. Sin credenciales reales.
2. **Cloudflared:** `infra/cloudflared/config.yml` de ejemplo con `ingress: [{ hostname: "*", service: http://nyspero:3000 }, { service: http_status:404 }]` y el `tunnel` UUID; `infra/cloudflared/README` con cómo correrlo en Dokploy o en el host y cómo designar `fallback.nyspero.com.ar` como Fallback Origin.
3. **Backups:** `scripts/backup-nyspero.sh` (pg_dump del servicio db + copia del volumen `nyspero-data`) y `docs/runbook-dokploy.md` con restore drill, rotación de `SECRET`, verificación de `/api/health`, `/api/jobs/reconcile` cada 15 min, verificación de Custom Hostnames y qué hacer si vuelve el 530.
4. **E2E:** `e2e/playwright.config.ts` y `e2e/specs/multitenant.spec.ts` con dos tenants y un dominio propio (hosts simulados vía `extraHTTPHeaders` Host o subdominios locales), verificando landing/registro, reserva pública, aislamiento A/B, sala de espera y panel; sin credenciales externas, contra el servidor local de desarrollo.
5. **Checklist de salida** en `docs/runbook-dokploy.md`: apex/subdominio/dominio propio respondiendo 200 con HTTPS válido, login, reserva, webhook y health en producción.

## Perímetros
| Agente | Exclusivo |
|---|---|
| Infra & CI | `docker-compose.dokploy.yml`, `infra/**`, `scripts/backup-nyspero.sh`, `docs/runbook-dokploy.md`, `package.json` raíz (solo script `test:e2e`) |
| QA | `e2e/**` |

Reglas habituales: sin git checkout/restore/stash/clean/reset, sin commit/push, sin npm ci/install, sin tocar archivos ajenos, sin inventar credenciales. Puerta: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` verdes; E2E se documenta cómo ejecutarlo (requiere servidor local levantado).

## Deploy real (pendiente de acceso del usuario)
Con SSH o API de Dokploy: crear proyecto Compose desde `yonyrmz/nyspero` rama `main`, cargar variables en la UI, aplicar `0042_rls.sql` con `nyspero_admin`, arrancar cloudflared con ingress `*`, configurar Fallback Origin y verificar los 3 hosts.

**Regla de cierre:** todo commit se despliega en el mismo turno (commit + push + pull/rebuild en Dokploy + verificación), salvo pausa explícita del usuario por mantenimiento del servidor; en ese caso queda registrado como deploy pendiente.