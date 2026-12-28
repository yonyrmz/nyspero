# CONTRATO-F9-WHATSAPP — WhatsApp Cloud API por negocio, teléfono obligatorio y correo solo formal

## Objetivo

1. **Teléfono de WhatsApp obligatorio** en toda solicitud de turno (no puede quedar opcional ni oculto). El email pasa a ser opcional y de uso formal, no canal de avisos cotidianos.
2. **WhatsApp Cloud API por negocio (BYO WABA):** cada comercio conecta su propio número/WABA y token permanente, con plantillas aprobadas, webhook y costos a cargo del negocio (tarifa Meta Argentina: utility US$0,026, marketing US$0,0618; 1.000 respuestas de servicio gratis/mes por número).
3. **Mensajes de turnos y campañas por WhatsApp:** `wa.me` (link prellenado, sin API) cuando el negocio no conectó Cloud API, y envío automático por plantilla aprobada cuando sí la conectó. **El canal Email se retira de las campañas** (Resend queda solo para usos formales: recibos, reseteo de contraseña, legales).

## Datos y reglas comunes

- Modelo ejecutor: `opencode-go/hy4-flash`. Perímetro exclusivo por archivo. **Prohibido** `git`, `npm install`, `npm ci`, push o deploy.
- Todo acceso a tablas con RLS corre bajo `businessScopedRoutes` o `runWithTenant`. Sin emojis; español `es-AR`; sin romper los 319 tests actuales ni F7/F8.
- Nomenclatura acordada (A1 la crea en `schema.ts` + migración `0050_whatsapp_por_negocio.sql` con journal idx 49; A2/A3 programan contra estos nombres):
  - `whatsapp_connections.business_id` text nullable, unique index `whatsapp_connections_business_id_idx` (null = conexión legacy de instalación)
  - `message_campaigns.template_name` text nullable, `message_campaigns.language` text default `"es_AR"` (para campañas `whatsapp`)
  - `MESSAGE_CHANNELS = ["wa_me", "whatsapp"]` (se elimina `"email"`)

## Onda 1 (paralela, perímetros disjoint)

### A1 · Server & Data — teléfono obligatorio + conexión por negocio

Dueño: `apps/server/src/db/schema.ts`, `apps/server/drizzle/0050_whatsapp_por_negocio.sql`, `apps/server/drizzle/meta/_journal.json`, `apps/server/src/lib/whatsapp.ts`, `apps/server/src/routes/channels.ts`, `packages/core/src/schemas.ts` (solo `bookingFormSchema`, `DEFAULT_BOOKING_FORM`, `bookingDetailsSchema`).

- `bookingFormSchema.phone` queda fijo `"required"` y `bookingDetailsSchema` siempre valida `phoneField(country)` sin importar `form.phone`; `email` sigue `FIELD_RULES` (opcional/oculto/requerido). Migración: normalizar `businesses.booking_form` existentes forzando `phone: "required"`.
- `whatsapp_connections.business_id` + `findConnection(businessId?)`, `sender(businessId?)`, `verifyNumber`, `templates`, `createTemplates` y `send` respetando el negocio; `channelRoutes` pasa `c.get("business").id`. Mantener compatibilidad con la conexión legacy (business_id null) solo si no hay propia.
- Webhook existente por `connection.id` sigue sirviendo; agregar manejo de `optout`/`optin` sobre `customers` si llega por webhook.
- Cambiar `MESSAGE_CHANNELS` a `["wa_me", "whatsapp"]` y agregar `template_name`/`language` en `message_campaigns` (sin tocar `lib/messages.ts` ni `routes/messages.ts`, son de A2).

### A2 · Server & Campañas — envío por WhatsApp Cloud

Dueño: `apps/server/src/lib/messages.ts`, `apps/server/src/routes/messages.ts`, `apps/server/src/lib/messages-senders.ts` (nuevo si hace falta).

- Retirar el canal `email` de `create`/`preview`/`deliverDue`: toda campaña es `wa_me` o `whatsapp`; `wa_me` genera `wa_me_url` en `ready` como hoy; `whatsapp` requiere `whatsapp.sender(businessId)` conectado y `template_name` aprobado, y `deliverDue` envía con `whatsapp.send(sender, { to: customer.phone, template, language, variables })` reutilizando `WHATSAPP_TEMPLATES` / variables del negocio y cliente, guardando `messageId`, `status` y `error` en `message_deliveries`.
- Respetar `customers.opt_out_messages` y dedupe existente; si el negocio no tiene Cloud API conectada, `create` con `whatsapp` devuelve error claro `whatsapp_not_connected`.
- No tocar `schema.ts`, `whatsapp.ts` ni `routes/channels.ts`.

### A3 · Web & Brand

Dueño: `apps/web/src/routes/admin/booking-form.tsx`, `apps/web/src/routes/admin/messages.tsx`, `apps/web/src/routes/admin/integrations.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/messages.ts`, `apps/web/src/i18n/es.ts`, `apps/web/src/i18n/en.ts`.

- En `booking-form.tsx`: teléfono mostrado como **Obligatorio fijo** (sin selector de regla), con texto aclarando que es el canal de avisos por WhatsApp; email queda como opcional/formal.
- En `messages.tsx`: quitar canal Email; ofrecer `wa.me` (por defecto) y **WhatsApp API**; cuando Cloud esté conectado, permitir elegir plantilla aprobada (`GET /channels/whatsapp/templates`) y verificar que el negocio tenga teléfono conectado antes de programar.
- En `integrations.tsx`: tarjeta "WhatsApp Cloud API (por negocio)" con carga de `Phone Number ID`, `WABA ID`, `Access Token` permanente, botón Verificar/Conectar, creación de plantillas y URL de webhook; textos de costos de Meta (utility US$0,026 / marketing US$0,0618, 1.000 respuestas gratis).
- Tipos en `lib/api.ts` y helpers en `lib/messages.ts`; traducciones es/en con paridad.

### A4 · QA Tests & Docs

Dueño: `apps/server/test/f9-whatsapp.test.ts` (nuevo), `docs/whatsapp-por-negocio.md` (nuevo).

- Tests: teléfono obligatorio aunque `booking_form.phone` diga optional/hidden; `findConnection(businessId)` aísla negocios; campaña `whatsapp` envía plantilla mockeada con variables y dedupe; `wa_me` sigue sin enviar; `email` rechazado en campañas; opt-out respetado.
- Docs es-AR: alta por negocio (Business Portfolio, WABA, número, System User, token, plantillas, webhook), costos Meta Argentina vigentes, diferencia `wa.me` vs Cloud API, y uso de email solo formal.

## Puerta y cierre

`npm run format`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` + commit/push/deploy conjunto + verificación en vivo (teléfono obligatorio, conexión por negocio, campaña `wa.me` yPlantillas). Sin enviar mensajes reales a clientes sin autorización.

## Ajuste de UX (pedido del usuario): asistente de campañas por pasos

La pantalla de campañas **no es un form plano**: es un stepper de 3 pasos para el dueño:

1. **¿Qué querés anunciar?** Motivos con presets: `special_service` (servicio especial, ej. depilación en días puntuales con equipos preparados, eligiendo el servicio), `vacations` (vacaciones/cierre, con fechas) y `other` (otro motivo, texto libre guiado). Texto base editable con variables.
2. **Destinatarios:** segmentación (todos con turno, por servicio, rango de fechas, estado) + selección manual con checkboxes y vista previa del alcance.
3. **Enviar:** canal `wa_me` o `whatsapp` (con plantilla aprobada si Cloud está conectado), vista previa del mensaje final y envío/programación; historial y entregas debajo.

`message_campaigns.reason` text nullable (`special_service` | `vacations` | `other`), agregado por A1 en `0050` y aceptado opcionalmente por A2 en `POST /messages`.
