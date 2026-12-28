# Nyspero — Estrategia multiagente y orquestación

**Objetivo:** ejecutar `PLAN-NYSPERO.md` (F0 → F5) con agentes especializados, sin colisiones de archivos y con una puerta de verificación obligatoria por fase.
**Base:** `sarrazola/openturnly` v1.5.1 clonado en `C:\Users\Yony\Documents\Proyecto predeterminado\nyspero`.
**Deploy destino:** Dokploy en Ubuntu Server (Compose + Traefik + Cloudflare Tunnel); guía `docs/deploy-dokploy.md`.
**Modelo ejecutor de subagentes:** `opencode-go/hy4-flash` (Hy4.1 flash). El usuario eligió `hy4 flash free`, pero el proveedor activo es OpenCode Go y rechaza modelos de OpenCode API (`opencode/hy4-flash-free`); el equivalente verificado del mismo proveedor es `opencode-go/hy4-flash`. Aplica a agentes desde F1 en adelante y al reintento de F0-server-brand.
**Orquestador:** sesión principal (yo), sin cambio de modelo. Los agentes no fusionan entre sí ni deciden cambios de arquitectura: proponen, implementan dentro de su perímetro y entregan evidencia.

---

## 1. Principios de orquestación

1. **Propiedad exclusiva de archivos:** cada archivo tiene un único dueño por fase. Dos agentes nunca escriben el mismo archivo ni el mismo directorio de tests.
2. **Contratos antes que código:** antes de despachar, el orquestador fija el contrato (rutas, tipos, nombres de tablas/columnas, códigos de error). Los agentes lo respetan sin improvisar.
3. **Paralelismo solo en perímetros disjoint:** tareas independientes van juntas en un mismo turno (`Promise.allSettled`); las que comparten un archivo van secuenciales.
4. **Puerta de salida por fase:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` + criterios de aceptación del plan. Si falla, el orquestador corrige o re-despacha al dueño correspondiente; **nunca se pasa a la fase siguiente con rojo**.
5. **Sin credenciales inventadas:** APIs externas (Cloudflare, Mercado Pago, Resend) se programan contra variables de entorno y se validan con mocks en tests; los valores reales los carga el usuario.
6. **Commits por fase** en rama `nyspero-mvp`, con mensaje `fase F# ...`. Ningún push a `sarrazola/openturnly` ni a `yonyrmz/policonsultorios`.
7. **Commit y deploy siempre en conjunto:** cada commit de código se publica y se despliega en el mismo turno (push a `nyspero-mvp` → pull y rebuild del servicio en Dokploy → verificación por HTTPS). No se dejan commits pendientes de deploy ni se acumulan cambios en local. Única excepción: si el usuario pide explícitamente no tocar el servidor (por ejemplo, apagarlo por mantenimiento), se hace el commit local, se registra como **deploy pendiente** y se despliega apenas lo autorice, sin push intermedio.

---

## 2. Roles

| Rol                   | Perímetro                                                                                                                                        | Responsabilidad                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Orchestrator**      | `PLAN-NYSPERO.md`, `PLAN-MULTIAGENTE.md`, integración, git                                                                                       | Decomponer fases, asignar dueños, resolver conflictos, correr la puerta, decidir avance               |
| **Web & Brand**       | `apps/web/**`, `apps/ios/**`                                                                                                                     | Rebrand visual, copy, i18n `es-AR`, manifest/PWA, vistas del panel y página pública                   |
| **Server & Data**     | `apps/server/**`, `packages/core/**`                                                                                                             | Esquema Drizzle, migraciones, middleware de host, RLS, rutas, pagos, notificaciones                   |
| **Infra & CI**        | `package.json`, `apps/*/package.json`, `packages/*/package.json`, `Dockerfile`, `docker-compose.yml`, `.env.example`, `.github/**`, `scripts/**` | Workspaces, build, Docker, variables, CI, tareas y backup                                             |
| **Docs & Legal**      | `README.md`, `docs/**`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE`                                                              | Documentación de producto, legales, conservación de atribución MIT                                    |
| **QA / Verificación** | `apps/server/test/**`, `apps/web/test/**` (si aplica), reportes de verificación                                                                  | Tests de aislamiento, concurrencia, dominios, seña y E2E; ejecuta la puerta y reporta fallos al dueño |

---

## 3. Matriz de despacho por fase

| Fase                     | Agentes en paralelo                                                                                                                                                    | Contrato / salida                                                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **F0 Fundación**         | Web & Brand · Infra & CI · Docs & Legal                                                                                                                                | Nombres `@nyspero/*`, `appName: "Nyspero"`, defaults ARS/`America/Argentina/Buenos_Aires`/`es-AR`, atribución MIT intacta; puerta verde |
| **F1 Tenant por host**   | Server & Data (`lib/tenant.ts`, `app.ts`, `access.ts`, `public.ts`) · Web & Brand (rutas apex/panel) · QA (tests A/B)                                                  | `resolveTenantByHost`, `hostBusiness`, `requestOrigin`, `trustedOrigins` dinámico, `domains` table; A/B aislados                        |
| **F1b Dominios propios** | Server & Data (`lib/cloudflare.ts`, `routes/domains.ts`, reconciliador) · Web & Brand (UI dominio) · Infra & CI (túnel `*`, fallback, env)                             | Custom Hostnames API, DCV TXT, estados reales, revocación inmediata                                                                     |
| **F2 SaaS comercial**    | Server & Data (`plans`, `subscriptions`, `usage_counters`, `/api/registro`,superadmin API) · Web & Brand (`/registro`, onboarding, superadmin UI) · QA (trial/límites) | Trial 14 d, cobro planes MP, suspensión/reactivación                                                                                    |
| **F3 RLS y hardening**   | Server & Data (rol `nyspero_app`, políticas, `withBusiness`) · QA (tests RLS/IDOR/concurrencia)                                                                        | `SET LOCAL app.business_id`, suite A/B en verde                                                                                         |
| **F4 Producto Nyspero**  | Server & Data (sala de espera, `wa_me`, Resend) · Web & Brand (waiting-room, PWA, landing, legales) · Docs & Legal                                                     | Flujo registro → reserva → check-in → aviso                                                                                             |
| **F5 Deploy y calidad**  | Infra & CI (Dokploy, túnel, backups) · QA (E2E dos tenants + dominio propio) · Orchestrator (verificación en producción)                                               | 200 en apex, subdominio y dominio propio; 530 resuelto                                                                                  |

---

## 4. Protocolo de entrega de cada agente

Cada agente devuelve:

1. Archivos creados/editados (rutas exactas).
2. Cambios de contrato (si agregó columna, ruta o variable de entorno).
3. Comandos ejecutados y resultado.
4. Riesgos o decisiones pendientes para el orquestador.

El orquestador **no asume** que un agente corrió la puerta: la ejecuta él al integrar.

---

## 5. Puerta de verificación (comandos en PowerShell)

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

Criterios adicionales del plan (`PLAN-NYSPERO.md` §7) verificados antes de cerrar cada fase. En Windows PowerShell no usar `&&`: ejecutar cada comando por separado y chequear `exitCode`.

**Cierre conjunto (principio 7):** con la puerta verde, el orquestador hace commit + push + deploy en Dokploy + verificación del resultado en vivo antes de dar por terminada la tarea o fase.

---

## 6. Reglas de resolución de conflictos

- Si dos fases necesitan tocar el mismo archivo, el orquestador lo reserva y lo edita él o lo asigna a un solo agente en turno secuencial.
- Si un agente propone cambiar un contrato ya fijado (por ejemplo renombrar `hostBusiness`), debe detenerse y reportarlo antes de escribir.
- Los tests de un módulo los escribe el mismo agente que implementa el módulo; los tests de integración A/B los escribe QA.
- Ningún agente desactiva RLS, validaciones de host, firma de webhooks ni rate limits para "hacer pasar" un test.

---

## F6-RLS — Contexto de tenant obligatorio bajo RLS

Contrato: `CONTRATO-F6-RLS.md`. Orquestador: sesión principal. Modelo ejecutor: `opencode-go/hy4-flash`.

Onda 1 (perímetros disjoint, sin `git` ni `npm install`):

- **A1 Server & Data** (`db/client.ts`, `app.ts`, `routes/scoped.ts`, `lib/rls.ts`): endurecer `runWithTenant` + `tenantAwarePool`.
- **A2 Server & Jobs** (`lib/automations.ts`, `lib/reconcile-domains.ts`): contexto por negocio en loops de fondo.
- **A3 QA Auditor** (solo lectura): inventario de accesos a tablas RLS sin contexto.
- **A4 QA Tests** (`test/rls-context.test.ts`): regresión de contexto y flujo registro → subscription → imágenes.

Cierre: puerta (`npm run format`, `lint`, `typecheck`, `test`, `build`) + commit/push/deploy conjunto + verificación en vivo (registro, facturación, integraciones, logo, página de reservas, Yateré intacto).

## F7-QR — Seña con QR dinámico de Mercado Pago

Contrato: `CONTRATO-F7-QR.md`. Orquestador: sesión principal. Modelo ejecutor: `opencode-go/hy4-flash`.

Onda 1 (perímetros disjoint, sin `git` ni `npm install`):

- **A1 Server & Data** (`lib/payments.ts`, `routes/payments.ts`, `routes/public.ts`, `db/schema.ts`, `0048_mp_qr.sql`, journal): store/POS idempotente, orden QR `POST /v1/orders` con `type_response.qr_data`, `qrEnabled` por negocio.
- **A2 Web & Brand** (`public-page.tsx`, `booking-qr.tsx`, `admin/payments.tsx`, `lib/api.ts`, `lib/booking.ts`, i18n es/en): QR en confirmación, vigencia, verificación y toggle en Pagos.
- **A3 QA Tests** (`test/mp-qr.test.ts`): payload QR, idempotencia store/POS, cancelación y confirmación por webhook.
- **A4 Docs** (`docs/mercadopago-qr.md`): alta de sucursal/caja, prueba y limitaciones.

Cierre: puerta completa + commit/push/deploy conjunto + verificación en vivo con QR generado, sin cobro real sin autorización.

## F8-MENSAJES — Mensajería a clientes con turnos y días por servicio

Contrato: `CONTRATO-F8-MENSAJES.md`. Orquestador: sesión principal. Modelo ejecutor: `opencode-go/hy4-flash`.

Onda 1 (perímetros disjoint, sin `git` ni `npm install`):

- **A1 Server & Data** (`schema.ts`, `0049_mensajes.sql`, journal, `lib/messages.ts`, `routes/messages.ts`, `routes/scoped.ts`): `message_campaigns`/`message_deliveries`, `opt_out_messages`, segmentación, Email Resend, links `wa.me`, scheduler.
- **A2 Server & Agenda** (`availability.ts`, `schemas.ts`, `schedules.ts`, `routes/services.ts`, `lib/locations.ts`): días hábiles y anticipación mínima por servicio.
- **A3 Web & Brand** (`admin/messages.tsx`, `business-details.tsx`, `services.tsx`, `lib/api.ts`, `lib/messages.ts`, i18n es/en): campañas, vista previa, entregas con "Abrir WhatsApp", editor de días/anticipación.
- **A4 QA Tests & Docs** (`test/messages.test.ts`, `test/service-availability.test.ts`, `docs/mensajes-a-clientes.md`).

Cierre: puerta completa + conectar `messages.deliverDue` al loop en `app.ts` + commit/push/deploy conjunto + verificación en vivo sin mensajes reales a clientes sin autorización.

## F9-WHATSAPP — WhatsApp Cloud API por negocio, teléfono obligatorio y correo solo formal

Contrato: `CONTRATO-F9-WHATSAPP.md`. Orquestador: sesión principal. Modelo ejecutor: `opencode-go/hy4-flash`.

Onda 1 (perímetros disjoint, sin `git` ni `npm install`):

- **A1 Server & Data** (`schema.ts`, `0050_whatsapp_por_negocio.sql`, journal, `lib/whatsapp.ts`, `routes/channels.ts`, `schemas.ts`): teléfono obligatorio en reservas, `whatsapp_connections.business_id`, `MESSAGE_CHANNELS = ["wa_me","whatsapp"]`, plantillas y webhook por negocio.
- **A2 Server & Campañas** (`lib/messages.ts`, `routes/messages.ts`): envío por plantilla Cloud API, retiro de Email de campañas, dedupe y opt-out.
- **A3 Web & Brand** (`booking-form.tsx`, `messages.tsx`, `integrations.tsx`, `lib/api.ts`, `lib/messages.ts`, i18n es/en): teléfono fijo obligatorio, selector de canal/plantilla y alta de WhatsApp por negocio.
- **A4 QA Tests & Docs** (`test/f9-whatsapp.test.ts`, `docs/whatsapp-por-negocio.md`).

Cierre: puerta completa + commit/push/deploy conjunto + verificación en vivo sin mensajes reales a clientes sin autorización.
