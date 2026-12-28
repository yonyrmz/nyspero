# CONTRATO-F6-RLS — Contexto de tenant obligatorio bajo RLS

## Problema

La migración 0042 activa RLS con `FORCE ROW LEVEL SECURITY` en 34 tablas y el runtime de producción usa `nyspero_app` (`NOBYPASSRLS`). Las políticas exigen `business_id = current_setting('app.business_id', true)`. Varios flujos no fijaban esa variable en la conexión exacta y fallaban con 500:

- `POST /api/registro` → insert en `locations`.
- `GET /api/businesses/:id/subscription` (pestaña Plan y facturación) → insert en `subscriptions`.
- `settings`, `integraciones`, subida de logo en páginas de reservas → mismas rutas `/api/businesses/:id/*`.

En PGlite (tests) el usuario es `postgres` y 0042 omite RLS, por lo que la suite no lo detectaba.

## Solución marco (orquestador, ya aplicada en working tree)

- `apps/server/src/db/client.ts`: `runWithTenant(businessId, fn)` con `AsyncLocalStorage` y `tenantAwarePool` que ejecuta `set_config('app.business_id', ..., false)` al prestar cada conexión y resetea a `''` al no haber contexto.
- `apps/server/src/app.ts`: middleware global envuelve `next()` en `runWithTenant(ctx.hostBusiness?.id ?? null, ...)`.
- `apps/server/src/routes/scoped.ts`: middleware de negocio envuelve `next()` en `runWithTenant(business.id, ...)` (cubre apex `/api/businesses/:id/*`).

## Reglas para todos los agentes

- Modelo ejecutor: `opencode-go/hy4-flash`.
- **Prohibido** ejecutar comandos `git` o `npm install` / `npm ci`.
- **Perímetro exclusivo de archivos**; no tocar archivos de otros agentes.
- Sin credenciales inventadas; sin emojis; español `es-AR`.
- Toda escritura a tablas con RLS debe ocurrir con `app.business_id` fijado en la conexión usada, sin fugas entre negocios.

## Onda 1 (paralela, perímetros disjoint)

### A1 · Server & Data — núcleo del contexto

Dueño: `apps/server/src/db/client.ts`, `apps/server/src/app.ts`, `apps/server/src/routes/scoped.ts`, `apps/server/src/lib/rls.ts`.
Revisar y endurecer el marco: rutas de `pg.Pool` usadas por Drizzle (`query`, `connect`, `transaction`), liberación de clientes en error, reset del setting, ausencia de fugas entre tenants, interacción con `withBusiness` (`SET LOCAL`) y con `runWithTenant` anidado. Corregir defectos dentro del perímetro y reportar evidencia.

### A2 · Server & Jobs — tareas en segundo plano

Dueño: `apps/server/src/lib/automations.ts`, `apps/server/src/lib/reconcile-domains.ts`.
Auditar y corregir los loops que consultan/escriben tablas con RLS fuera de petición (`sweep`, `deliverDue`, `start`, `reconcileDomains`): envolver cada unidad de trabajo por `business.id` con `runWithTenant` de `../db/client.ts`, manteniendo semántica y tests existentes.

### A3 · QA — auditoría de cobertura (solo lectura)

Sin escritura de archivos. Recorrer `apps/server/src` y listar todo acceso a `db` sobre tablas con RLS que pueda ejecutarse sin `app.business_id` (rutas públicas, webhooks, MCP, cron, auth, jobs), con `archivo:línea` y severidad. No proponer cambios de arquitectura; entregar inventario accionable.

### A4 · QA — tests de regresión

Dueño: `apps/server/test/rls-context.test.ts` (archivo nuevo; no modificar otros tests).
Agregar tests que verifiquen: `runWithTenant` aísla valores anidados y restaura al salir; `withBusiness` fija `app.business_id` dentro de la transacción y no la filtra fuera; el alta de comercio (`POST /api/registro`) y la consulta `/api/businesses/:id/subscription` crean y leen sus propios datos en el mismo flujo. Usar el patrón de `apps/server/test/saas.test.ts` y no depender de red.

## Puerta de verificación (orquestador)

```sh
npm run format
npm run lint
npm run typecheck
npm test
npm run build
```

- verificación en vivo: `POST /api/registro`, `GET /api/businesses/:id/subscription`, integraciones, subida de logo, página de reservas y hosts de Yateré intactos.

## Cierre

Commit + push a `nyspero-mvp` + deploy en Dokploy + tester de producto en el mismo turno (principio 7 de `PLAN-MULTIAGENTE.md`). Sin tocar Yateré ni su despliegue.

## Resolución de A3 (auditoría de cobertura) — migración 0047

A3 confirmó que além de las rutas del panel existen flujos legítimamente multi-tenant desde el apex (resolución de dominios, reservas por `/{slug}`, webhooks de pago y suscripción, superadmin, encuestas, invitaciones, sweeps de pagos/calendar) que **no pueden** ejecutarse con un único `app.business_id`.

Decisión del orquestador: migración `0047_rls_unscoped_service.sql` reescribe las 30 políticas para que:

- con `app.business_id` fijado (toda petición de un negocio), RLS confina estrictamente a ese tenant;
- sin contexto (operaciones de servicio/apex, autorizadas por la aplicación), el acceso multi-tenant sigue posible.

Esto complementa el contexto por petición (A1) y por negocio en background (A2), sin relajar el aislamiento del tráfico de tenant.
