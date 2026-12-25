# Nyspero — Plan de ejecución sobre OpenTurnly (producto comercial multi-tenant)

**Fecha:** 2026-12-25
**Base elegida:** `sarrazola/openturnly` v1.5.1 (MIT), clonado en `C:\Users\Yony\Documents\Proyecto predeterminado\nyspero`.
**Referencia histórica:** el clon anterior de Yateré (`policonsultorios`) quedó en `..\nyspero-yatere-base` con su plan; **no se usa ni se mezcla**.
**Relación con Yateré:** Nyspero es producto nuevo e independiente; `yatere.com.ar` sigue operativo y no se toca.
**Requisito central:** multi-tenant real por **subdominio `{slug}.nyspero.com.ar` y dominio propio de cada comercio**, panel 100% operativo, registro self-service, planes y facturación SaaS, cero stubs.
**Platea:** comercios argentinos de servicios, ARS, `es-AR`, `America/Argentina/Buenos_Aires`.

---

## 0. Decisiones cerradas

| Tema              | Decisión                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base              | OpenTurnly (MIT, TypeScript, Hono + React/Vite, PostgreSQL + Drizzle, Better Auth)                                                                               |
| Alta de comercios | **Self-service** desde `nyspero.com.ar/registro`, con onboarding de 3 pasos y trial de 14 días                                                                   |
| Seña              | **Opcional por servicio** — ya existe `SERVICE_PAYMENT_MODES = ["none","optional","deposit","full"]`, `online_payments` con Mercado Pago, expiración y reembolso |
| WhatsApp          | **Enlaces `wa.me` prellenados** como canal por defecto; conservar WhatsApp Cloud API ya implementada como opción de pago por comercio                            |
| Email             | Resend (SMTP o API) sobre `apps/server/src/lib/email.ts`; `send.nyspero.com.ar` ya tiene SPF y DKIM                                                              |
| Aislamiento       | `businessId` en todas las tablas de negocio (ya existe) + **RLS PostgreSQL** + rol de runtime `NOBYPASSRLS`                                                      |
| Acceso            | Subdominios `{slug}.nyspero.com.ar` **y dominios propios** (CNAME verificado, TLS automático vía Cloudflare for SaaS)                                            |
| DNS actual        | `nyspero.com.ar`, `www` y `*.nyspero.com.ar` → túnel `5433c9c3-...cfargotunnel.com`, zona `93a1f5c18bd65adba80fab5d87ec51c4` en plan Free                        |
| Licencia          | MIT: se conserva el aviso de copyright de OpenTurnly en `LICENSE`/`NOTICE` y atribución visible                                                                  |

---

## 1. Qué ya trae OpenTurnly (no rehacer)

Verificado en el código clonado:

| Capacidad                                                                                               | Archivos                                                                                        |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Multi-negocio, `businesses.slug` único, `shortId`, timezone, moneda, locale, branding                   | `apps/server/src/db/schema.ts` (L148), `routes/businesses.ts`, `lib/businesses.ts`              |
| Aislamiento por `businessId` y roles `owner` / `admin` / `professional`                                 | `lib/access.ts`, `routes/scoped.ts`, `apps/web/src/routes/admin/business-access.tsx`            |
| Página pública de reservas sin cuenta, código de gestión, `wa.me`/`.ics`, embed, QR                     | `routes/public.ts`, `apps/web/src/routes/public-page.tsx`, `components/booking-qr.tsx`          |
| Disponibilidad, horarios, split shifts, feriados por país, buffers, límites                             | `lib/schedules.ts`, `lib/holidays.ts`, `core` (`slotsForDate`, `visibleSlots`)                  |
| Agenda día/semana/mes/lista, mover turnos, no-shows, export                                             | `apps/web/src/routes/admin/agenda.tsx`, `appointments-list.tsx`, `routes/appointments.ts`       |
| **Seña opcional con Mercado Pago** por comercio, checkout, expiración, webhook y reembolso              | `lib/payments.ts`, `routes/payments.ts`, `routes/deposits.ts`, `online_payments` (L1093)        |
| WhatsApp Cloud API, SMTP, Twilio, Google Calendar y Google Meet, workflows/automations, MCP por negocio | `lib/{whatsapp,email,sms,google-calendar,calendar-sync,automations}.ts`, `apps/server/src/mcp/` |
| Anti-bot ALTCHA, rate limits, surge brake, honeypot, `TRUST_PROXY`, secure headers                      | `lib/booking-guard.ts`, `lib/rate-limit.ts`, `lib/client-ip.ts`, `app.ts`                       |
| Clientes, ventas, caja, gift cards, inventario, reportes, apps móviles                                  | `routes/*.ts`, `apps/web/src/routes/admin/*`                                                    |
| Tests Vitest, Biome, Docker Compose, PGlite en dev                                                      | `package.json`, `docker-compose.yml`, `Dockerfile`                                              |

**Ventaja clave sobre Yateré:** OpenTurnly **ya nació multi-negocio** con `businessId` en todas las tablas y ya resuelve pagos, WhatsApp, Google Calendar y roles. El trabajo se concentra en acceso por host, SaaS comercial y marca.

---

## 2. Arquitectura objetivo (subdominios + dominios propios)

```
nyspero.com.ar (apex, hostBusiness = null)
  ├─ /                 landing comercial Nyspero
  ├─ /registro         alta self-service de comercio
  ├─ /login            login superadmin
  ├─ /superadmin/*     consola global (planes, comercios, métricas, auditoría)
  ├─ /privacidad, /terminos, /data-deletion
  └─ /{slug}           compatibilidad: página pública por ruta (opcional)

{slug}.nyspero.com.ar  ─┐
{host propio verificado}─┴─> hostBusiness = businesses (activa = true)
  ├─ /                 página pública de reservas del comercio
  ├─ /login            login del comercio
  ├─ /admin            panel del comercio (mismas rutas actuales bajo /admin/:businessCode)
  ├─ /api/public/*     disponibilidad y reservas (bizId del host)
  └─ /api/businesses/:id/*  solo si :id === hostBusiness.id

Host desconocido, inactivo o no verificado -> 404, nunca sirve datos
```

**Regla de oro:** `businessId` se deriva **siempre** del `Host` resuelto o de la sesión/API key validada contra ese host. Nunca de body, query ni header editable. Todo request de tenant pasa por `withBusiness(businessId)` (`SET LOCAL app.business_id`) y RLS respalda en DB.

### 2.1 Resolución de host (`apps/server/src/lib/tenant.ts`, nuevo)

1. Normalizar `c.req.header("host")` (quitar puerto, minúsculas, rechazar IP y caracteres raros).
2. Apex (`APP_DOMAIN`, `www.APP_DOMAIN`) → `null`. En apex solo se permiten rutas de producto; `/api/businesses/*` y `/admin/:code/*` responden 404 salvo sesión `superadmin`.
3. `{slug}.APP_DOMAIN` → `businesses WHERE slug = slug AND activa = true`.
4. Otro host → `domains JOIN businesses WHERE hostname = host AND domains.estado = 'activo' AND businesses.activa = true`.
5. Middleware en `app.ts` (antes de rutas): `c.set("hostBusiness", b)` y `c.set("requestOrigin", "https://" + host)`.
6. `findBusinessWithAccess` (`lib/access.ts`) agrega validación: `business.id === hostBusiness.id`, si no → 404. Lo mismo para `findBusinessForKey` y `publicRoutes.findBusiness`.
7. `config.trustedOrigins` deja de ser solo `[appUrl]`: incluir los orígenes de `businesses`/`domains` activos (caché corta) para que Better Auth acepte login y reset en cualquier subdominio o dominio propio.
8. Reemplazar `config.appUrl` en la generación de links (invitaciones, reset, emails, `wa.me`, Google Calendar `returnOrigin`, MCP) por `c.get("requestOrigin")` o `https://{slug}.APP_DOMAIN` / `https://{dominioPrincipal}`.

### 2.2 Dominios propios con Cloudflare for SaaS

La zona está en **Free**: Custom Hostnames estándar (con fallback origin) funciona en Free; **Apex Proxying sin CNAME requiere Enterprise**. Diseño funcional sin cambiar de plan:

1. Crear registro proxied `fallback.nyspero.com.ar` → CNAME al túnel y designarlo _Fallback Origin_ en Custom Hostnames.
2. Configurar ingress del túnel con `hostname = "*"` hacia el servicio Nyspero (hoy el túnel sirve solo `nyspero.com.ar` y `*.nyspero.com.ar`; sin `*`, un dominio propio da 421/530).
3. Nueva tabla `domains`: `id`, `business_id`, `hostname` (único), `es_principal`, `estado` (`pendiente_dns|verificando|activo|error|revocado`), `ssl_status`, `cf_hostname_id`, `verification_record`, `verified_at`, timestamps.
4. `POST /api/businesses/:id/domains` (solo `admin`): valida hostname, lo reserva contra slugs y domains, llama a Cloudflare API `POST /zones/{ZONE}/custom_hostnames` con `ssl.method = "txt"` y devuelve el registro TXT `_cf-custom-hostname.{host}` y el CNAME `host CNAME fallback.nyspero.com.ar` listos para copiar.
5. `POST .../domains/:domId/verify`: consulta `GET /zones/{ZONE}/custom_hostnames/{cfId}` y actualiza `estado`/`ssl_status`; activa el host solo cuando `ssl.status = "active"`.
6. Job reconciliador cada 15 min: sincroniza estados, reintenta DCV, desactiva dominios de comercios suspendidos y elimina el Custom Hostname en Cloudflare al revocar.
7. Apex del comercio: ofrecer `turnos.comercio.com.ar` (CNAME) o CNAME flattening en el DNS del comercio; documentar en el panel el límite del plan Free sin prometer apex universal.
8. Sin `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ZONE_ID`, el panel muestra error explícito y **no** simula éxito.

---

## 3. Cambios de esquema (Drizzle, migraciones incrementales)

`apps/server/src/db/schema.ts` ya tiene `businessId` en las tablas de negocio; **no reescribir el esquema**. Agregar:

| Tabla                | Campos                                                                                                                                                                   | Propósito                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `domains`            | `business_id` FK, `hostname` uq, `es_principal`, `estado`, `ssl_status`, `cf_hostname_id`, `verification_record`, `verified_at`                                          | dominios propios y estado SSL real |
| `plans`              | `codigo` uq (`trial`, `basico`, `pro`, `enterprise`), `precio_mensual_ars`, `max_profesionales`, `max_turnos_mes`, `dominio_propio`, `whatsapp_cloud`, `google_calendar` | catálogo SaaS                      |
| `subscriptions`      | `business_id` uq, `plan_id`, `estado` (`trial                                                                                                                            | activa                             | morosa                   | cancelada`), `trial_hasta`, `proximo_cobro`, `payment_reference` | ciclo de vida comercial |
| `usage_counters`     | `business_id`, `periodo` (`YYYY-MM`), `turnos_creados`, `avisos_enviados`, uq `(business_id, periodo)`                                                                   | límites del plan                   |
| `superadmin_audit`   | `actor_id`, `accion`, `target_business_id`, `metadata`, `created_at`                                                                                                     | auditoría global                   |
| `businesses` (alter) | `activa` bool default true, `plan_id` FK, `published_at` (ya existe), `whatsapp_mode` (`wa_me                                                                            | cloud_api`)                        | suspensión, plan y canal |

**RLS:** todas las tablas con `business_id` ya lo tienen, así que las políticas son uniformes:
`USING (business_id = current_setting('app.business_id', true))` y `WITH CHECK (...)`; rol `nyspero_app NOBYPASSRLS` para runtime, `nyspero_admin` para migraciones y superadmin. Helper `withBusiness(db, businessId, fn)` envuelve las escrituras críticas y las consultas del middleware.

---

## 4. SaaS comercial y permisos

**Registro self-service (apex):** habilitar `POST /api/registro` solo en el apex (el signup genérico de Better Auth sigue bloqueado en `app.ts`): valida slug + email + contraseña + nombre del negocio → crea `user`, `business` (borrador, ARS, `America/Argentina/Buenos_Aires`, `es`), `business_members` (`admin`), `subscriptions` (trial 14 días), `usage_counters` → email de bienvenida por Resend → cookie de sesión → redirige a `https://{slug}.nyspero.com.ar/admin?onboarding=1`.

**Onboarding 3 pasos** (reutilizar `NewBusinessPage` y `SettingsPage`):

1. Servicios (nombre, duración, precio ARS, seña opcional y monto).
2. Profesionales, horarios semanales y feriados/bloqueos.
3. Publicar, copiar link, compartir por `wa.me`, opción de conectar dominio propio.

**Límites y trial:** middleware en `routes/scoped.ts` y guard en `routes/public.ts` consultan `subscriptions` + `usage_counters`; si trial expiró o se superó el límite, bloquean nuevas reservas con mensaje claro y el panel muestra upgrade. Superadmin puede suspender/reactivar un comercio (`businesses.activa = false` → 404 inmediato en su host).

**Roles (sobre los existentes):**

| Acción                                     | superadmin (apex) | admin del comercio | professional | cliente                   |
| ------------------------------------------ | ----------------- | ------------------ | ------------ | ------------------------- |
| Planes, suspensión, métricas globales      | Sí                | No                 | No           | No                        |
| Dominios, integraciones, plan del comercio | Sí                | Sí                 | No           | No                        |
| Servicios, horarios, equipo, ventas        | —                 | Sí                 | No           | No                        |
| Agenda y sala de espera                    | —                 | Sí                 | Sus turnos   | Reserva propia con código |

---

## 5. Funciones nuevas de producto

1. **Sala de espera:** ampliar `APPOINTMENT_STATUSES` con `en_espera` y `en_atencion`, agregar `checked_in_at` / `attended_at` en `appointments`; `POST /api/businesses/:id/appointments/:id/check-in` y `/start`; vista `/admin/:code/waiting-room` en vivo (polling o SSE) reutilizando el QR de check-in existente. `BUSY_STATUSES` se mantiene intacto.
2. **Canal `wa.me`:** agregar `wa_me` en `lib/whatsapp.ts` como proveedor por defecto cuando el comercio no conectó Cloud API; genera link prellenado con nombre del comercio, servicio, fecha/hora y **el host activo del tenant** (subdominio o dominio propio); registra entrega en `deliveries`. Cloud API queda disponible para comercios que quieran envío automático de pago.
3. **Resend:** `lib/email.ts` ya soporta SMTP (Resend ofrece relay SMTP) o sumar `RESEND_API_KEY` con `fetch`; `EMAIL_FROM=nyspero@send.nyspero.com.ar`.
4. **PWA y marca:** `apps/web/public/manifest.webmanifest`, íconos, colores, título y copy Nyspero; personaje y visuales de `C:\Users\Yony\Downloads\Nyspero`; `i18n/es.ts` fijado como `es-AR` por defecto.
5. **Legales:** `/privacidad`, `/terminos`, `/data-deletion` en el apex (Ley 25.326; baja de datos de un comercio y export CSV ya existente).
6. **Módulos opcionales:** inventario, caja, gift cards y encuestas se mantienen pero se pueden ocultar por `feature_flags` según el plan para no distraer el flujo de turnos.

---

## 6. Fases (una por vez; cada una cierra con `npm run lint && npm run typecheck && npm test && npm run build`)

| Fase                     | Tareas                                                                                                                                                                                                                                                                        | Estimación | Criterio de aceptación                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **F0 Fundación**         | Repo propio `yonyrmz/nyspero` (cambiar `origin`, conservar atribución MIT), renombrar paquetes/workspaces a `@nyspero/*`, `appName: "Nyspero"`, rebrand visual/copy/i18n es-AR, `docker-compose`/`Dockerfile`/`.env.example`, defaults ARS + `America/Argentina/Buenos_Aires` | 10 h       | Build/lint/typecheck/test verdes, sin rastros de "OpenTurnly" fuera de la atribución legal                                                   |
| **F1 Tenant por host**   | `lib/tenant.ts`, middleware en `app.ts`, `domains` + migración, `findBusinessWithAccess`/`findBusinessForKey`/`publicRoutes` validados contra host, `trustedOrigins` dinámico, links por `requestOrigin`, compatibilidad `/{slug}` en apex                                    | 22 h       | Dos comercios aislados por subdominio; host inexistente/inactivo da 404; token de A rechazado en B; todos los links apuntan al host correcto |
| **F1b Dominios propios** | Cloudflare for SaaS API, fallback origin, ingress `*`, UI de dominio en panel y superadmin, verifies, reconciliador 15 min                                                                                                                                                    | 18 h       | `turnos.comercio.com.ar` con DNS + certificado válido resuelve al tenant correcto y muestra estado real; revocar corta acceso de inmediato   |
| **F2 SaaS comercial**    | `/api/registro` + `/registro`, `plans/subscriptions/usage_counters/superadmin_audit`, trial 14 d, límites, cobro de planes con Mercado Pago, consola superadmin en apex, suspensión/reactivación                                                                              | 22 h       | Comercio se registra solo, trial expira, límite se aplica, superadmin suspende y reactiva; pagos y webhooks reales                           |
| **F3 RLS y hardening**   | Rol `nyspero_app NOBYPASSRLS`, políticas en todas las tablas con `business_id`, `withBusiness`, tests de aislamiento A/B e IDOR, rate limit por comercio, secrets cifrados                                                                                                    | 14 h       | RLS verificado con `SET LOCAL`; suite A/B en verde sin filtrar datos entre comercios                                                         |
| **F4 Producto Nyspero**  | Sala de espera (estados, check-in, vista en vivo), `wa.me` por defecto, Resend, onboarding 3 pasos, PWA, landing + legales                                                                                                                                                    | 20 h       | Flujo completo: registro → onboarding → reserva con seña opcional → check-in → aviso por email y `wa.me`                                     |
| **F5 Deploy y calidad**  | Dokploy `nyspero` (Node ≥24 + PostgreSQL 18), túnel Cloudflare con ingress `*`, fallback origin, Custom Hostnames, resolver 530 actual, backups, E2E Playwright con dos tenants + dominio propio                                                                              | 16 h       | `nyspero.com.ar`, `{slug}.nyspero.com.ar` y dominio propio responden 200 con HTTPS válido; criterios §7 verdes                               |

**Total estimado: ~122 h** (MVP comercial F0–F2 + F1b + F4: ~92 h).

---

## 7. Definición de "funcional" (criterios de salida, sin excepciones)

Ninguna fase cierra si queda botón sin acción, `TODO`, dato hardcodeado o respuesta simulada.

1. **Aislamiento:** A no lee ni modifica nada de B (por ID directo, host manipulado o API key); RLS activo y comprobado.
2. **Dominios:** subdominio nuevo funciona al instante; dominio propio pasa por DNS → TXT → certificado → activo; revocar corta el acceso en el acto.
3. **Panel:** cada CRUD persiste en PostgreSQL y se refleja al recargar y en la página pública; validaciones y errores claros.
4. **Turnos y seña:** `optional` confirma sin pago o retiene con `pending_payment` según servicio; webhook de Mercado Pago idempotente; dos reservas simultáneas del mismo profesional/horario → una sola gana; cancelar/reprogramar por código funciona.
5. **Avisos:** email Resend entregable y link `wa.me` con el host activo del tenant; entregas deduplicadas.
6. **Comercial:** registro self-service, onboarding, trial y límites reales, upgrade/downgrade, suspensión desde superadmin.
7. **Operación:** `/api/health` ampliado (DB, túnel, reconciliador), backups con restore drill, logs por `businessId`, sin secretos en el repo.
8. **Sala de espera:** check-in y cambios de estado se reflejan en el panel y en la agenda.

Suite: Vitest (unitarios + aislamiento + concurrencia) y Playwright E2E con **dos tenants y un dominio propio** en cada release.

---

## 8. Entorno, DNS y deploy

```env
APP_URL=https://nyspero.com.ar
APP_DOMAIN=nyspero.com.ar
DATABASE_URL=postgres://...            # runtime: nyspero_app (NOBYPASSRLS)
DATABASE_MIGRATE_URL=postgres://...    # migraciones: nyspero_admin
SECRET=<>=32 chars>
TRUST_PROXY=true
POSTGRES_PASSWORD=...
RESEND_API_KEY=...
EMAIL_FROM=nyspero@send.nyspero.com.ar
MERCADOPAGO_ACCESS_TOKEN=...           # fallback; cada comercio conecta el propio en el panel
CLOUDFLARE_API_TOKEN=...               # Custom Hostnames + DNS read
CLOUDFLARE_ZONE_ID=93a1f5c18bd65adba80fab5d87ec51c4
CF_FALLBACK_HOSTNAME=fallback.nyspero.com.ar
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

- **Cloudflare Tunnel:** ingress `hostname = "*"` → `http://nyspero:3000`; fallback `fallback.nyspero.com.ar` CNAME al túnel; Custom Hostnames activo.
- **Dokploy (Ubuntu Server):** servicio `nyspero` separado con PostgreSQL 18, vía proyecto Docker Compose; guía en `docs/deploy-dokploy.md`; **no tocar** Yateré.
- **Hoy:** `nyspero.com.ar` devuelve 530 (origen del túnel apagado); se resuelve en F5 con runbook de reconexión.

---

## 9. Riesgos y mitigación

| Riesgo                               | Mitigación                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Fuga entre comercios                 | Regla de oro + validación en `access.ts`/`public.ts` + RLS + tests A/B                               |
| `Host` falso o dominio ajeno         | `resolveTenantByHost` contra `businesses`/`domains` activos; túnel de confianza y `TRUST_PROXY=true` |
| Dominio propio sin certificado / 421 | Custom Hostnames + ingress `*` + DCV antes de activar; estados reales de Cloudflare                  |
| Apex de cliente en plan Free         | Documentar límite; ofrecer `turnos.` o CNAME flattening                                              |
| Webhook o aviso duplicado            | Idempotencia existente en `online_payments`/`deliveries`, reforzada por RLS y tests                  |
| Links rotos por `APP_URL` global     | `requestOrigin` por request + `trustedOrigins` dinámico                                              |
| Mezclar con Yateré                   | Base separada, repo propio, sin migración de datos clínicos                                          |
| Túnel en 530                         | Verificación y runbook en F5                                                                         |

---

## 10. Handoff para el agente de desarrollo

1. Trabajar **solo** en `C:\Users\Yony\Documents\Proyecto predeterminado\nyspero` (clon de OpenTurnly). No tocar `..\nyspero-yatere-base` ni el deploy de Yateré.
2. Crear rama `nyspero-mvp` y **no** hacer push a `sarrazola/openturnly`; al cerrar F0 configurar `origin` hacia el repo propio `yonyrmz/nyspero` cuando el usuario lo autorice.
3. Seguir F0 → F1 → F1b → F2 → F3 → F4 → F5 sin saltear; cerrar cada fase con lint/typecheck/test/build y los criterios del §7.
4. Ante credenciales o cambios de DNS/Cloudflare, preguntar; **nunca** inventar credenciales ni simular pagos, SSL o entregas.
5. Todo en español `es-AR`, ARS, sin emojis, conservando la atribución MIT de OpenTurnly.
