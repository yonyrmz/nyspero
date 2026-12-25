# Contrato F3 — RLS, hardening y cobro de planes

**Orden:** F2 cerrada y pusheada (`73d4947`), 269 tests verdes. **Modelo ejecutor:** `opencode-go/hy4-flash`. Deploy: Dokploy/Ubuntu + PostgreSQL 18. Sin emojis, es-AR, ARS.

## Alcance

1. **RLS PostgreSQL:** rol de runtime `nyspero_app` (`NOBYPASSRLS`), `ENABLE`/`FORCE ROW LEVEL SECURITY` en todas las tablas con `business_id`, políticas `USING`/`WITH CHECK` sobre `current_setting('app.business_id', true)`, helper `withBusiness(db, businessId, fn)` con `SET LOCAL app.business_id` dentro de `db.transaction`. Rol `nyspero_admin` para migraciones y superadmin. Migración `0042_rls.sql`; documentar en `docs/deploy-dokploy.md` que `DATABASE_URL` debe usar `nyspero_app` y `DATABASE_MIGRATE_URL` el owner.
2. **Cobro de planes con Mercado Pago:** `POST /api/businesses/:id/subscription/plan` `{planId}` crea una preferencia/orden de pago real contra la API de Mercado Pago (token global `MERCADOPAGO_ACCESS_TOKEN` como fallback; `config.mercadopagoApiUrl` ya permite stub en tests) y guarda `subscriptions.paymentReference`; `POST /api/webhooks/mercadopago/subscription` verifica firma/idempotencia y activa la suscripción (`estado: activa`, `proximoCobro`), con auditoría. Sin token → 503 `mercadopago_not_configured`, sin simular pagos. Webhook duplicado no genera doble activación.
3. **Hardening:** rate limit por tenant (además de IP) en `/api/registro`, `/api/auth/*` y reservas públicas; `/api/health` ampliado con estado de DB; logs con `businessId`; secretos de integraciones cifrados con `encryptSecret` existente; sin secretos en repo.

**Fuera de F3:** sala de espera, `wa.me`, Resend, Google Calendar, landing/legales/PWA, E2E y deploy (F4/F5).

## Regla de verificación de RLS en este entorno

No hay PostgreSQL ni Docker en la máquina de desarrollo: la suite corre sobre PGlite. Por eso:

- La migración 0042 es SQL estándar para PostgreSQL real (se aplica en Dokploy con el rol owner).
- Los tests **no fingen** RLS: validan `withBusiness` (el `SET LOCAL` se ejecuta y el filtro se aplica en las consultas que lo usan), la presencia/consistencia de las políticas en el SQL de la migración, y el aislamiento A/B ya existente.
- Las rutas críticas (reserva pública, alta de dominio, activación de suscripción) usan `withBusiness` o transacciones que fijan `app.business_id`.

## API (Server & Data)

| Ruta                                          | Acceso                 | Contrato                                                                                     |
| --------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------- |
| `POST /api/businesses/:id/subscription/plan`  | admin/owner del tenant | `{planId}` → `{ checkoutUrl, amount, currency: "ARS" }` o 503 `mercadopago_not_configured`   |
| `POST /api/webhooks/mercadopago/subscription` | firma MP               | idempotente por `paymentReference`/`id`; activa suscripción; 200 siempre que esté verificado |
| `GET /api/health`                             | público                | `{ ok, db, ... }` con chequeo real de DB                                                     |

## Web & Brand

- Pestaña "Plan y facturación": el botón de cambio de plan pasa a ser funcional (`POST .../subscription/plan`), muestra el link de pago real y maneja `mercadopago_not_configured` con mensaje honesto; ya no dice "espera F3".
- i18n: mismas claves en `es.ts` y `en.ts`. Conservar personaje al 20% y todos los contratos previos.

## QA

`apps/server/test/hardening.test.ts` y `apps/server/test/billing.test.ts` (nuevos): `withBusiness` fija y aísla el `business_id`, políticas de la migración cubren todas las tablas con `business_id` y usan `current_setting`, cobro de plan con stub HTTP local de Mercado Pago, webhook duplicado idempotente, sin token → 503 sin cambios de estado, rate limit por tenant, y `/api/health` con DB. Sin desactivar validaciones ni simular pagos/SSL.

## Perímetros

| Agente        | Exclusivo                                                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server & Data | `apps/server/src/**` (salvo `test/**`), `apps/server/drizzle/**`, `packages/core/**` si hace falta, `docs/deploy-dokploy.md` (solo sección de roles de DB) |
| Web & Brand   | `apps/web/src/**`                                                                                                                                          |
| QA            | `apps/server/test/hardening.test.ts`, `apps/server/test/billing.test.ts`                                                                                   |

Reglas habituales: sin git checkout/restore/stash/clean/reset, sin commit/push, sin npm ci/install, sin tocar archivos ajenos. Puerta: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` verdes.
