# CONTRATO-F8-MENSAJES — Mensajería a clientes con turnos y días por servicio

## Objetivo

Dos capacidades para un comercio de depilación (y cualquier servicio con preparación de equipos):

1. **Mensajes / Difusión** a clientes que registraron turnos, segmentados por servicio, rango de fechas o estado, con compositor de texto y variables, canales **Email (Resend, envío automático)** y **WhatsApp `wa.me` (link prellenado por cliente, sin API de Meta)**, programación, registro de entregas, dedupe y baja/"no molestar". Diseñado para sumar WhatsApp Cloud API después sin cambiar el modelo.
2. **Días hábiles por servicio + anticipación mínima**, para que la página de reservas solo ofrezca un servicio en los días en que se puede realizar y con la preparación necesaria.

## Datos y reglas comunes

- Clientes = `customers` (ficha por negocio con `phone` y/o `email`, **sin cuenta ni login**). Clave de contacto: `phone` / `email`. `appointments.code` es el código corto del turno.
- Modelo ejecutor: `opencode-go/hy4-flash`. Perímetro exclusivo por archivo. **Prohibido** `git`, `npm install`, `npm ci`, push o deploy.
- Todo acceso a tablas con RLS corre bajo `businessScopedRoutes` (ya fija `app.business_id`). Sin emojis; español `es-AR`; no romper los 299+ tests actuales ni el flujo de Checkout Pro / QR.
- Columnas nuevas acordadas (A1 las crea en `schema.ts` y migración; A2 y A3 programan contra estos nombres exactos):
  - `customers.opt_out_messages` boolean NOT NULL default false
  - `services.available_weekdays` integer[] nullable (ISO 1=lunes .. 7=domingo; null = todos los días)
  - `services.min_lead_hours` integer nullable (null o 0 = sin anticipación)
  - `message_campaigns`: `id`, `business_id`, `name`, `channel` (`wa_me` | `email`), `segment` (json), `message`, `status` (`draft` | `scheduled` | `sending` | `sent` | `cancelled`), `scheduled_at` nullable, `created_at`, `updated_at`
  - `message_deliveries`: `id`, `business_id`, `campaign_id`, `customer_id`, `appointment_id` nullable, `channel`, `recipient`, `rendered_text`, `wa_me_url` nullable, `dedupe_key` unique, `status` (`pending` | `ready` | `sent` | `failed` | `skipped`), `error` nullable, `sent_at` nullable, `created_at`, `updated_at`

## Onda 1 (paralela, perímetros disjoint)

### A1 · Server & Data — mensajería

Dueño: `apps/server/src/db/schema.ts`, `apps/server/drizzle/0049_mensajes.sql`, `apps/server/drizzle/meta/_journal.json`, `apps/server/src/lib/messages.ts` (nuevo), `apps/server/src/routes/messages.ts` (nuevo), `apps/server/src/routes/scoped.ts`.

- Migración `0049_mensajes.sql` con `--> statement-breakpoint`, journal con idx siguiente al último (hoy 47 -> idx 48).
- `createMessages(deps)` con:
  - `preview(businessId, segment)`: cuenta y devuelve destinatarios (`customers` con turno en ese negocio, excluyendo `opt_out_messages`, filtrando por `serviceId`, rango de fechas y `estado` del turno), deduplicados por cliente, con último turno.
  - `create(businessId, input)`: valida segment no vacío, renderiza variables `{{nombre}}`, `{{apellido}}`, `{{fecha}}`, `{{hora}}`, `{{servicio}}`, `{{codigo}}`, `{{negocio}}`; crea campaña y entregas con `dedupe_key` único `msg:{campaignId}:{customerId}`.
    - `channel = "email"`: requiere `email` del cliente; encola entregas `pending` y el sweeper las envía con `email.send` (Resend/SMTP existente); incluye pie de baja en el texto.
    - `channel = "wa_me"`: requiere `phone` del cliente; arma `wa_me_url` con `https://wa.me/<teléfono del negocio>?text=...` y texto prellenado, entrega en estado `ready` (sin envío automático). Incluye línea "BAJA" para darse de baja.
  - `list`, `deliveries`, `cancel`, `optOut(customerId, boolean)`, `deliverDue(now)` (procesa `scheduled_at` y entregas `pending` de email, con reintentos y límite por tick).
- Rutas en `routes/messages.ts` montadas en `scoped.ts` en `/messages`: `GET /`, `POST /preview`, `POST /`, `GET /:id/deliveries`, `POST /:id/cancel`, `POST /opt-out`. Solo admins (`access.role === "professional"` -> 403). Sin exponer tokens.
- Conectar `deliverDue` al loop de `automations.start()` **sin modificar `automations.ts`**: pasar `messages?.deliverDue` como callback opcional desde `app.ts`? No: `app.ts` es de A1? No está en tu perímetro. En su lugar, `createMessages` expone `deliverDue` y A1 lo registra en `deps` para que el orquestador lo conecte en `app.ts` al integrar (reportar el nombre exacto).

### A2 · Server & Agenda — días por servicio y anticipación

Dueño: `packages/core/src/availability.ts`, `packages/core/src/schemas.ts` (solo `serviceSchema`), `apps/server/src/lib/schedules.ts`, `apps/server/src/routes/services.ts`, `apps/server/src/lib/locations.ts`.

- `slot` filtering: `slotsForDate` / `slotsBetween` reciben opcionalmente `availableWeekdays` y `minLeadHours` del servicio; excluyen fechas cuyo ISO weekday no esté en `availableWeekdays` y horarios anteriores a `now + minLeadHours`. Mantener compatibilidad con llamadas actuales (parámetros opcionales).
- `loadSchedules` devuelve/propaga los datos del servicio necesarios; `serviceRoutes` POST/PATCH aceptan `availableWeekdays` (array de enteros 1..7 o null) y `minLeadHours` (entero >=0 o null), validados en `serviceSchema`.
- Sin tocar `schema.ts` ni migraciones (A1 los crea).

### A3 · Web & Brand — UI de Mensajes y editor de Servicios

Dueño: `apps/web/src/routes/admin/messages.tsx` (nuevo), `apps/web/src/routes/admin/business-details.tsx`, `apps/web/src/routes/admin/services.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/messages.ts` (nuevo), `apps/web/src/i18n/es.ts`, `apps/web/src/i18n/en.ts`.

- Nuevo tab **"Mensajes"** en `Configuración` (solo admin): formulario de campaña (nombre, segmento por servicio/fecha/estado, vista previa de destinatarios, canal Email / WhatsApp `wa.me`, mensaje con variables y botón insertar variable, programación opcional), historial de campañas y tabla de entregas con **"Abrir WhatsApp"** por destinatario en modo `wa_me` y copia de texto.
- En editor de **Servicios**: selector de días de la semana (lunes..domingo) y campo "Anticipación mínima (horas)".
- Tipos en `lib/api.ts` y helper en `lib/messages.ts`; traducciones `messages.*` y `services.availableWeekdays/minLeadHours` en es/en con paridad, sin borrar claves existentes. Mismo estilo, dark/light, targets >=44px, sin desbordes 320–1440.

### A4 · QA Tests & Docs

Dueño: `apps/server/test/messages.test.ts` (nuevo), `apps/server/test/service-availability.test.ts` (nuevo), `docs/mensajes-a-clientes.md` (nuevo).

- Tests: segmentación por servicio/fecha/estado, exclusión de `opt_out_messages`, render de variables, dedupe, envío email mockeado, generación de `wa.me` sin envío automático, cancelación, y filtro de días/anticipación en disponibilidad.
- Docs en es-AR: cómo crear una campaña de depilación, canales, límites de `wa.me`, baja de clientes, días por servicio y migración futura a WhatsApp Cloud API.

## Puerta y cierre

`npm run format`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` + commit/push/deploy conjunto en Dokploy + verificación en vivo (preview de segmento, campaña `wa.me` y restricción de días en la página de reservas). Sin cobros ni mensajes reales a clientes sin autorización.
