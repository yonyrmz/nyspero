# Contrato F2 — SaaS comercial (self-service, planes, trial, superadmin)

**Orden:** F1b cerrada y pusheada (`7c16261`). **Modelo ejecutor:** `opencode-go/hy4-flash`. Deploy: Dokploy/Ubuntu. Sin emojis, es-AR, ARS.

## Alcance F2 (lo que se construye ahora)

- Registro self-service de comercios en el apex.
- Catálogo de planes, suscripción con trial de 14 días y límites de uso reales.
- Consola superadmin en el apex: alta manual, activar/suspender, cambio de plan/trial, métricas y auditoría.
- UI: `/registro`, onboarding de 3 pasos, `/superadmin`, pestaña "Plan y facturación" (información real de plan/trial/uso).

**Queda para F3:** cobro efectivo de planes con Mercado Pago, señas, WhatsApp/Resend/Google Calendar, RLS y hardening. F2 NO simula pagos: la UI muestra el plan y el uso reales, y el upgrade queda explícitamente condicionado a la conexión de Mercado Pago.

## Contratos de datos (Server & Data, `apps/server/src/db/schema.ts` + migración `0041_*`)

| Tabla             | Campos                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plans`           | `id`, `codigo` uq (`trial`,`basico`,`pro`,`enterprise`), `nombre`, `precioMensualARS` (minor units, bigint), `maxProfesionales`, `maxTurnosMes`, `dominioPropio`, `whatsappCloud`, `googleCalendar`, `activo` |
| `subscriptions`   | `id`, `businessId` uq FK, `planId` FK, `estado` (`trial`,`activa`,`morosa`,`cancelada`), `trialHasta`, `proximoCobro`, `paymentReference`, timestamps                                                         |
| `usageCounters`   | `businessId`, `periodo` (`YYYY-MM`), `turnosCreados`, `avisosEnviados`, uq `(businessId, periodo)`                                                                                                            |
| `superadminAudit` | `id`, `actorId`, `accion`, `targetBusinessId`, `metadata` jsonb, `createdAt`                                                                                                                                  |
| `users` (alter)   | `USER_ROLES` pasa a `["superadmin","owner","member"]`; `requireSuperadmin(c)` en `lib/http.ts`                                                                                                                |

Seed: insertar los 4 planes en la migración (sin inventar precios de mercado: `basico` 0 para prueba interna, `pro`/`enterprise` valores en ARS definidos en código y fácilmente editables). Toda cuenta creada por `/api/registro` es `member`; el `owner` de la instalación sigue siendo el de `/api/setup`.

## API (Server & Data)

| Ruta                                    | Acceso                 | Contrato                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/registro`                    | público, **solo apex** | `{nombre, slug, email, password, cuit?}` → valida slug contra `businesses`, `domains` y reservados (`checkSlug`), crea cuenta + sesión (`createAccountAndSignIn`), negocio en borrador (`activa: true`, ARS, `America/Argentina/Buenos_Aires`, `es`), `businessMembers` rol `admin`, `subscriptions` trial 14 días, `usageCounters` del mes; responde 201 `{ url: "https://{slug}.{appDomain}/admin?onboarding=1" }`. Rate limit por IP y email. |
| `GET /api/slug-disponible?slug=`        | público, apex          | `{ disponible }`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET /api/planes`                       | público, apex          | `{ plans }` (solo activos, ARS)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET /api/superadmin/businesses`        | `superadmin`, apex     | lista con plan, estado, trial, uso del mes y dominios                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /api/superadmin/businesses`       | `superadmin`, apex     | alta manual (mismo efecto que registro, sin sesión)                                                                                                                                                                                                                                                                                                                                                                                              |
| `PATCH /api/superadmin/businesses/:id`  | `superadmin`, apex     | `{ activa?, planId?, trialHasta?, estado? }`; al suspender/activar invalidar `invalidateTenantCache` y `auth.invalidateTrustedOrigins()`                                                                                                                                                                                                                                                                                                         |
| `DELETE /api/superadmin/businesses/:id` | `superadmin`, apex     | baja definitiva + auditoría                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET /api/superadmin/audit`             | `superadmin`, apex     | últimas acciones                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**Límites:** `lib/subscriptions.ts` centraliza `requireActiveSubscription(businessId)` y `checkLimit(businessId, tipo)`. Se aplica en `routes/scoped.ts` (altas de profesionales/servicios/turnos) y `routes/public.ts` (reservas): trial vencido o plan cancelado/moroso → 402 `subscription_required`; superar `maxTurnosMes` o `maxProfesionales` → 409 `plan_limit_reached`. `turnosCreados` se incrementa en la misma transacción que la reserva. Los negocios existentes sin `subscriptions` reciben trial automático al primer acceso (backfill lazy), para no romper tests ni instalaciones previas.

## Web & Brand

- `apps/web/src/routes/registro.tsx` (o equivalente) + ruta `/registro` en `router.tsx`: formulario con validación en vivo de slug (`/api/slug-disponible`), contraseña mínima, y redirección a la `url` devuelta.
- Onboarding 3 pasos visible con `?onboarding=1`: servicios → profesionales/horarios → publicar y compartir; reutilizar pantallas existentes, sin pantallas de adorno.
- `/superadmin` en apex: listado, activar/suspender, cambio de plan/trial, métricas y auditoría (datos reales de la API).
- Pestaña "Plan y facturación" en settings: plan, días de trial, uso del mes; upgrade con mensaje honesto hasta F3.
- i18n: mismas claves en `es.ts` y `en.ts`. Conservar personaje al 20%, `useHost`, `slugFromHost`, `@nyspero/core`, `nyspero.*`.

## QA

`apps/server/test/saas.test.ts` (nuevo): registro self-service end-to-end, slug duplicado/reservado, trial activo, trial vencido bloquea reserva con `subscription_required`, límite de turnos/profesionales, suspensión desde superadmin corta el host de inmediato, reactivación, y que un `member` no puede llamar `/api/superadmin/*`. Sin desactivar validaciones ni simular pagos.

## Perímetros

| Agente        | Exclusivo                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| Server & Data | `apps/server/src/**` (salvo `apps/server/test/**`), `apps/server/drizzle/**`, `packages/core/**` si hace falta |
| Web & Brand   | `apps/web/src/**`                                                                                              |
| QA            | `apps/server/test/saas.test.ts`                                                                                |

Reglas habituales: sin git checkout/restore/stash/clean/reset, sin commit/push, sin npm ci/install, sin tocar archivos ajenos. Puerta de salida: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` verdes.
