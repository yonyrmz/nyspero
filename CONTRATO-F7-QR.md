# CONTRATO-F7-QR — Seña con QR dinámico de Mercado Pago

## Objetivo

Ofrecer en la confirmación de reserva un **QR dinámico de Mercado Pago** (`qr_data`) para pagar la seña sin salir de la página, manteniendo el checkout actual como alternativa. El turno sigue en `pending_payment` hasta que el webhook `Order (Mercado Pago)` o el sweep confirman la orden, reutilizando toda la máquina de estados de `lib/payments.ts`.

## Contrato oficial de Mercado Pago (Orders API + QR, 2026)

- Requiere **sucursal y caja (POS)** de la cuenta que cobra:
  - `POST /users/{user_id}/stores` (`user_id` = `/users/me.id`, ya guardado como `payment_connections.accountId`).
  - `POST /v1/pos` con `store_id` y `external_id` determinista `nyspero-{businessId}`; idempotente por negocio. Guardar `externalPosId` en `payment_connections`.
- Creación de orden QR: `POST /v1/orders` con `Authorization: Bearer <accessToken>`, `X-Idempotency-Key`, body mínimo:
  `{ type: "qr", total_amount: "50.00", external_reference: "<id>", expiration_time: "PT15M", config: { qr: { external_pos_id, mode: "dynamic" } }, transactions: { payments: [{ amount: "50.00" }] } }`
- Respuesta: `id` (orderId) y `type_response.qr_data`. Guardar `qr_data` en `online_payments` y servirlo al frontend.
- Cancelación de orden QR: `POST /v1/orders/{orderId}/cancel`.
- Webhook `Order (Mercado Pago)` → `/api/public/payments/mercadopago` (ya configurado en Prueba y Producción). El Access Token nunca sale del servidor; `qr_data` no incluye credenciales.

## Reglas comunes

- Modelo ejecutor: `opencode-go/hy4-flash`. Perímetro exclusivo por archivo.
- **Prohibido** `git`, `npm install`, `npm ci`, push o deploy.
- Sin emojis; español `es-AR`; no romper el flujo de Checkout Pro ni los 299 tests actuales.
- El QR se habilita por negocio desde `Configuración → Pagos`; sin regresión para negocios que no lo activen.

## Onda 1 (paralela, perímetros disjoint)

### A1 · Server & Data

Dueño: `apps/server/src/lib/payments.ts`, `apps/server/src/routes/payments.ts`, `apps/server/src/routes/public.ts`, `apps/server/src/db/schema.ts`, `apps/server/drizzle/0048_mp_qr.sql`, `apps/server/drizzle/meta/_journal.json`.
Implementar: columna `external_pos_id` en `payment_connections` y `qr_data` en `online_payments` (ALTER con `--> statement-breakpoint`); creación idempotente de store/POS al conectar o al activar QR; `hold()` con `mode: "qr"` generando la orden QR y guardando `qr_data`; exponer `qrData` en `GET /api/public/businesses/:slug/payments/:id` y en la respuesta de reserva; cancelación QR equivalente a la actual; activación/desactivación del QR por negocio en `PUT /api/businesses/:id/payments`. Mantener intacto el flujo Checkout Pro y los tipos `Payments`.

### A2 · Web & Brand

Dueño: `apps/web/src/routes/public-page.tsx`, `apps/web/src/components/booking-qr.tsx`, `apps/web/src/routes/admin/payments.tsx`, `apps/web/src/lib/api.ts`, `apps/web/src/lib/booking.ts`, `apps/web/src/i18n/es.ts`, `apps/web/src/i18n/en.ts`.
Implementar: en la confirmación de reserva con seña, si la respuesta trae `qrData`, mostrar el QR (reutilizar `BookingQr` / `qr-code-styling`, sin dependencias nuevas) con el monto, cuenta regresiva de vigencia y botón "Ya pagué / Verificar" que consulta el estado del pago; mantener el botón de Checkout Pro si no hay QR. En `Configuración → Pagos`, toggle "Cobrar con QR" y URL de webhook. Traducciones es/en sin tocar otras claves; targets >=44px, sin desbordes 320–1440, dark/light igual que el resto.

### A3 · QA Tests

Dueño: `apps/server/test/mp-qr.test.ts` (archivo nuevo).
Tests con fetch mockeado: payload exacto de `POST /v1/orders` para QR (type, config.qr.mode, total_amount string, transactions, idempotency), extracción de `qr_data`, activación idempotente de store/POS, cancelación y confirmación vía webhook `notified()`, sin llamadas de red reales.

### A4 · Docs & Legal

Dueño: `docs/mercadopago-qr.md`.
Documentar alta de sucursal/caja, activación del QR por negocio, flujo de reserva, webhook, prueba con credenciales de test y limitaciones (app de Mercado Pago del comprador, expiración 15 min).

## Puerta y cierre

`npm run format`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. Commit + push + deploy en Dokploy + verificación en vivo (QR generado con token de prueba/producción, sin cobro real sin autorización).
