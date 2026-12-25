# Contrato F4 — Producto Nyspero (sala de espera, wa.me, Resend, legales)

**Orden:** F3 cerrada y pusheada (`1069968`), 281 tests verdes. **Modelo ejecutor:** `opencode-go/hy4-flash`. Deploy: Dokploy/Ubuntu. Sin emojis, es-AR, ARS.

## Alcance

1. **Sala de espera:** ampliar `APPOINTMENT_STATUSES` con `en_espera` y `en_atencion` (y `BUSY_STATUSES` para que sigan ocupando el horario), columnas `checkedInAt`/`attendedAt` en `appointments`; endpoints de check-in, iniciar atención y finalizar; `GET /api/businesses/:id/waiting-room` con los turnos del día; vista en vivo `/admin/:code/sala-espera` con polling. Migración `0043_*`.
2. **WhatsApp `wa.me` por defecto:** `businesses.whatsappMode` (`wa_me` | `cloud_api`, default `wa_me`); `lib/wa-me.ts` genera links prellenados con nombre del comercio, servicio, fecha/hora y **el host activo del tenant** (`requestOrigin` o dominio principal); se registran en `deliveries` con canal `wa_me` y dedupe real. Cloud API existente queda como opción.
3. **Email Resend:** si `RESEND_API_KEY` está configurado, `lib/email.ts` usa la API de Resend (`https://api.resend.com/emails`, `Authorization: Bearer`, `from` = `EMAIL_FROM`); si no, mantiene SMTP actual. Sin credenciales no se finge envío; el panel lo indica.
4. **Google Calendar:** feature flag global `GOOGLE_CALENDAR_FEATURE` (default `off`) y por plan (`plans.googleCalendar`); un fallo de Google nunca bloquea la reserva (ya es así, verificar).
5. **Landing y legales en el apex:** `nyspero.com.ar/` muestra la landing del producto (copy actual: "Nyspero toma los turnos por vos", 3 pasos, ARS, hecho en Argentina) con CTA a `/registro` y acceso a `/login`; `/privacidad`, `/terminos`, `/data-deletion` en español es-AR (Ley 25.326, baja de datos y export ya existente). PWA e íconos del personaje se conservan; el personaje puede aparecer en la landing con la misma identidad.

**Fuera de F4:** deploy real en Dokploy, E2E con dominio propio real, backups y resolver el 530 (F5).

## Reglas

- Ningún botón sin acción, ningún dato hardcodeado ni envío simulado. Links `wa.me` siempre con el host del tenant (subdominio o dominio propio activo).
- Sin credenciales reales: tests con stubs HTTP locales para Resend/Cloud API, nunca llamadas externas.
- Conservar F0-F3: personaje al 20% en el panel de acceso, `useHost`, `slugFromHost`, RLS/`withBusiness`, dominios propios, registro, planes, trial y superadmin.

## API (Server & Data)

| Ruta                                                            | Acceso                                 | Contrato                                                                                                                                  |
| --------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/businesses/:id/waiting-room`                          | admin/profesional/recepción del tenant | `{ appointments: [{ id, code, customer, service, startsAt, estado, checkedInAt, attendedAt }] }` (día actual en zona horaria del negocio) |
| `POST /api/businesses/:id/appointments/:appointmentId/check-in` | admin/recepción                        | → `en_espera`, setea `checkedInAt`                                                                                                        |
| `POST .../start`                                                | admin/recepción/profesional            | → `en_atencion`, setea `attendedAt`                                                                                                       |
| `POST .../finish`                                               | admin/recepción/profesional            | → `completado` (o estado final equivalente ya usado por la app)                                                                           |
| `GET /api/businesses/:id/notifications/preview`                 | admin                                  | `{ waMeUrl, emailConfigured, googleEnabled }` con datos reales                                                                            |
| `POST /api/businesses/:id/notifications/preview`                | admin                                  | envía email de prueba SOLO si hay proveedor configurado; si no, 503 `email_not_configured`                                                |

## Web & Brand

- `LandingPage` en apex, rutas legales, sala de espera con polling y acciones reales, pestaña de integraciones con modo WhatsApp/teléfono, estado de Resend y Google, e i18n con claves idénticas en `es.ts` y `en.ts`.

## QA

`apps/server/test/waiting-room.test.ts`, `apps/server/test/notifications-wa.test.ts` (nuevos): transiciones de estado de sala de espera, `BUSY_STATUSES` sigue cubriendo los nuevos estados, link `wa.me` con host de subdominio y de dominio propio activo, dedupe de entregas, Resend con stub local (sin API real), `email_not_configured` sin cambios, y Google desactivado no bloquea la reserva.

## Perímetros

| Agente        | Exclusivo                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------- |
| Server & Data | `apps/server/src/**` (salvo `test/**`), `apps/server/drizzle/**`, `packages/core/**` si hace falta |
| Web & Brand   | `apps/web/src/**`, `apps/web/public/**` si hace falta                                              |
| QA            | `apps/server/test/waiting-room.test.ts`, `apps/server/test/notifications-wa.test.ts`               |

Reglas habituales: sin git checkout/restore/stash/clean/reset, sin commit/push, sin npm ci/install, sin tocar archivos ajenos. Puerta: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` verdes.
