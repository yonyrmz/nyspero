# Arquitectura

Nyspero es un monolito modular: un solo proceso de Node.js sirve la API, la app web y el loop
de tareas en segundo plano, respaldado por PostgreSQL. El objetivo es una instalación que
arranca con `docker compose up -d` y un código que un desarrollador nuevo puede leer en una
tarde. Es un fork de OpenTurnly v1.5.1 (MIT), especializado en comercios argentinos.

```
 Cliente  ──► https://{slug}.nyspero.com.ar           página pública de reservas
 Sitio    ──► https://{slug}.nyspero.com.ar/embed.js  la misma página dentro de su sitio
 Comercio ──► https://{slug}.nyspero.com.ar/admin     panel de administración
 Apex     ──► https://nyspero.com.ar                  registro self-service y superadmin
                       │
 ┌─────────────────────▼───────────── servicio nyspero ──────────┐
 │ Node.js + Hono                                               │
 │   /api/auth/*     Better Auth (sesiones)                     │
 │   /api/setup      cuenta de propietario en instalaciones own  │
 │   /api/registro   alta self-service en el apex               │
 │   /api/businesses API de administración (sesión requerida)   │
 │   /api/invitations                                           │
 │   /api/public/*   datos de reservas, sin login               │
 │   /<slug>/mcp     servidor MCP con clave ny_…                │
 │   /*              app React compilada (SPA fallback)         │
 └─────────────────────┬────────────────────────────────────────┘
                       ▼
       PostgreSQL 18 (servicio nyspero-db, volumen nyspero-db-data)
       — o PGlite embebido en desarrollo y tests
```

Los workspaces del monorepo publican `@nyspero/core`, `@nyspero/server` y `@nyspero/web`.

El puerto publicado en el host se define con `NYSPERO_PORT` (3000 por defecto); el secreto de
sesión se guarda en el volumen `nyspero-data`.

## Paquetes

| Path            | Rol                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core` | Código de dominio puro compartido por server y web: esquemas Zod, reglas de slugs, teléfonos y calendario. Sin I/O, fácil de testear. Publicado como `@nyspero/core`.             |
| `apps/server`   | App Hono (`src/app.ts`), rutas, Better Auth, esquema Drizzle y migraciones (PostgreSQL). Ejecuta TypeScript directo con type stripping de Node. Publicado como `@nyspero/server`. |
| `apps/web`      | App React + Vite: setup, login, invitaciones, panel y páginas públicas. El panel es un chunk cargado bajo demanda para que la página pública sea liviana.                         |

## Cuentas y acceso

- El **propietario** (`users.role = "owner"`) se crea en el primer arranque mediante
  `/api/setup` en instalaciones autohospedadas, o desde el Registration en el apex SaaS. Ve
  todos los comercios y la consola de superadministración.
- En la modalidad SaaS, el alta de comercios es **self-service** en `nyspero.com.ar`: valida
  slug, email, contraseña y nombre del comercio, crea el negocio en borrador con ARS,
  `America/Argentina/Buenos_Aires` y `es`, asigna rol `admin`, abre un trial de 14 días y
  redirige a `https://{slug}.nyspero.com.ar/admin?onboarding=1`.
- En instalaciones autohospedadas el registro público sigue deshabilitado: las personas se
  suman por **invitaciones** que devuelve el propietario, con link de un solo uso válido 7 días.
  Solo se guarda el hash SHA-256 del token.
- **Miembros** (`business_members`) solo ven los comercios a los que fueron agregados. Las
  solicitudes de otros comercios devuelven 404 para no revelar su existencia.
- **Aislamiento multi-tenant**: `businessId` se resuelve del `Host` (subdominio activo o
  dominio propio verificado) o de la sesión/API key validada contra ese host; nunca se acepta
  un `businessId` proveniente de body, query o header editable. PostgreSQL refuerza el
  aislamiento con Row Level Security y un rol de runtime `NOBYPASSRLS`.
- Las sesiones son cookies HTTP-only administradas por Better Auth. Los intentos fallidos de
  login se limitan por IP; la IP viene del socket o de `X-Forwarded-For` cuando
  `TRUST_PROXY=true`, y el header interno de propagación es `x-nyspero-client-ip`
  (ver `src/lib/client-ip.ts`).

### Bots en la página de reservas

Cualquiera puede abrir la página pública, así que las reservas falsas se frenan en capas, todas
autohospedadas y sin costo (`src/lib/booking-guard.ts`):

- **Prueba de trabajo** ([ALTCHA](https://altcha.org), MIT). `GET .../challenge` devuelve un
  puzzle firmado (PBKDF2-SHA-256) que la página resuelve en Web Workers mientras la persona
  elige horario; alrededor de un segundo en un teléfono. Cada reserva consume una prueba
  firmada para ese comercio, válida 10 minutos, de uso único y resuelta al menos 3 segundos
  después de emitida.
- **Límites** por red (IPv4 o IPv6 /64), por teléfono o email, y para desafíos y
  disponibilidad. Las direcciones internas (un proxy sin `TRUST_PROXY`, el gateway de Docker
  Desktop) no distinguen visitantes, así que se omiten en lugar de bloquear a todos juntos.
- **Freno ante picos** por comercio: cuando las reservas online de la última hora llegan a
  `max(12, 2 × la hora más cargada de las últimas dos semanas)`, durante una hora los puzzles
  toman unas 20 veces más, cada red tiene 2 reservas por hora, los admins ven un aviso en la
  agenda y al doble del umbral se detienen las reservas online hasta que pase la hora.
- Un campo honeypot y un máximo de 3 turnos próximos por cliente.

Ninguna defensa gratuita detiene por completo a un atacante decidido; el objetivo es que
llenar una agenda sea lento, caro y visible. Los límites y pruebas consumidas viven en memoria,
lo que adecua a la instalación de un solo proceso.

### La página de reservas dentro de otros sitios

`apps/web/public/embed.js` convierte los elementos `<div data-nyspero="<slug>">` en un iframe
de `/<slug>?embed=1`, o en un botón flotante que abre `/<slug>?embed=popup` sobre la página.
En modo embed la página quita fondo y encabezado y publica `nyspero:height` (en cada cambio
de tamaño), `nyspero:step` y `nyspero:close` al sitio, que ajusta el alto, vuelve arriba o
cierra el popup; el script solo escucha mensajes del origen de la instalación y de sus
propios frames. Las respuestas reciben `X-Frame-Options: SAMEORIGIN` de los secure headers de
Hono, salvo la ruta pública con `?embed`, que recibe
`Content-Security-Policy: frame-ancestors *` (`src/app.ts`). `embed.js` se sirve con
`Cross-Origin-Resource-Policy: cross-origin`.

### Roles

El propietario de la instancia puede hacer todo. Cada miembro de un comercio tiene un rol:

- `admin`: todo sobre ese comercio, incluidos sus usuarios (pero no crear ni borrar comercios).
- `professional`: vinculado a un perfil de profesional (`business_members.resource_id`).
  El router acotado solo permite rutas de agenda; las rutas de turnos limitan listados,
  horarios libres y cambios a su propio perfil. Pueden cargar y mover sus turnos, pero no
  cancelarlos.

Los admins crean cuentas con contraseña (`POST /members`); resetear una contraseña cierra la
sesión en todos los dispositivos. Un admin solo puede resetear la contraseña de alguien que
trabaje exclusivamente en comercios que administra.

Cada comercio tiene su propia página de login en `/<slug>/login`, con nombre, logo y colores.
Las cuentas son las mismas que en `/login` (una por email en toda la instalación); la página
del comercio cierra la sesión a quien no tiene acceso y lleva a los miembros directo a su
agenda. El navegador recuerda qué página usó para volver al salir.

### Agentes de IA (MCP)

Cada comercio tiene un servidor MCP en `/<slug>/mcp` (Streamable HTTP, stateless, SDK oficial
v2; `src/routes/mcp.ts`). Las pedidos exigen una clave de ese comercio
(`Authorization: Bearer ny_…`), creada en Configuración → Integraciones (MCP); solo se guarda
su hash SHA-256 (`api_keys`). El prefijo `ny_` identifica las claves de Nyspero. El tipo de
clave define las herramientas (`src/mcp/`):

- `agent`, para bots que atienden a clientes: info del comercio, servicios, profesionales,
  horarios libres, reserva y búsqueda, reprogramación o cancelación por código de turno más
  teléfono o email del cliente (cualquier diferencia se lee como "no encontrado"), dentro de
  `customer_change_notice_min`.
- `admin`: lo anterior más las reglas del comercio, agenda, clientes, servicios,
  profesionales, horarios, cierres, feriados, reglas de reserva y un resumen.

Las herramientas llaman a la propia API HTTP de Nyspero con la clave (las `admin` actúan como
admin en `/api/businesses/:id/…`; cualquier clave del comercio salta el puzzle y los límites de
red de la página pública), así que siguen la misma validación y reglas. Los turnos creados se
marcan `source = agent` con el nombre de la clave. Una clave no puede gestionar claves y las
claves de otro comercio reciben 401.

### Automatizaciones (webhooks salientes)

Las automatizaciones (`automations`) de un comercio combinan un disparador (turno creado,
reprogramado o cancelado, o cierto tiempo antes o después) con una lista ordenada de pasos
(`actions`, jsonb): hasta 5 pasos de webhook que postean datos del turno a una URL, y pasos
de espera que retrasan los pasos siguientes (`sendingSteps` en `src/lib/automations.ts` suma
las esperas). Cada paso tiene su propia entrega, así que un receptor que falla no detiene a
los demás. Cada envío es una fila en `automation_deliveries`, que es a la vez cola e
historial: los cambios encolan al instante; un loop dentro del proceso (cada 15 segundos, sin
servicio extra) encuentra recordatorios y seguimientos que vencieron (una `dedupe_key` de
automatización, turno y momento evita duplicados) y envía lo pendiente, reintentando a los
1, 5 y 30 minutos.

Cada entrega incluye las cabeceras `x-nyspero-event`, `x-nyspero-delivery`,
`x-nyspero-timestamp`, `x-nyspero-test` (en pruebas) y `x-nyspero-client-ip` cuando aplica, y
se firma con `X-Nyspero-Signature` (HMAC-SHA256 de `<timestamp>.<body>` con el secreto de la
automatización). El JWT opcional de autenticación lleva `iss: "nyspero"`. Los destinos dentro
de la red del servidor se rechazan salvo `WEBHOOKS_ALLOW_PRIVATE=true`.

Un paso también puede mensajear al cliente por `wa.me`, WhatsApp Cloud API
(`src/lib/whatsapp.ts`) o email con Resend/SMTP (`src/lib/email.ts`), por la misma cola e
historial. Las credenciales se cifran con `SECRET` (`src/lib/secrets.ts`).

Los pagos online (`src/lib/payments.ts`, [payments.md](payments.md)) pertenecen a cada
comercio, no a la instalación: seña opcional en ARS con Mercado Pago Argentina. La reserva
retiene el horario como `pending_payment`; el estado de la orden en Mercado Pago manda, se
lee al volver el cliente, en la notificación y en cada barrido.

## Validación y errores

Los mismos esquemas Zod de `@nyspero/core` validan formularios en el navegador y pedidos en
el servidor. Los errores se devuelven con códigos estables (`{ error: { code, fields } }`) y
la app web los traduce al `es-AR` del comercio.

Los esquemas normalizan lo que escribe la persona: nombres sin espacios repetidos, emails en
minúsculas y teléfonos parseados con `libphonenumber-js` y guardados en E.164
(`+5491123456789`). La app web los muestra con `formatPhone` (`+54 9 11 2345-6789`).

## Datos

Tablas: `users`, `sessions`, `accounts`, `verifications` (Better Auth), `businesses`,
`business_members`, `invitations`, `business_images`, `services`, `resources` (profesionales,
canchas…), `resource_services`, `weekly_hours`, `closures`, `holiday_overrides`,
`customers`, `appointments`, además de las tablas de dominios, suscripciones y métricas de
Nyspero. Ver [`apps/server/src/db/schema.ts`](../apps/server/src/db/schema.ts).

Convenciones:

- IDs son strings aleatorios (UUIDs).
- Timestamps se guardan en milisegundos desde epoch (UTC).
- Cada comercio tiene una zona horaria IANA (`America/Argentina/Buenos_Aires` por defecto).
  Los horarios de apertura son hora local y los turnos son instantes UTC.
- Precios son enteros en la unidad menor de la moneda (centavos de ARS); la moneda pertenece
  al comercio.
- Los tokens enviados por link se guardan hasheados.
- El país de feriados se deriva de la zona horaria (`countryForTimeZone`, con datos de
  date-holidays), así que feriados y horarios siempre coinciden.
- Clientes se emparejan por móvil E.164, y si no, por email (único por comercio); uno de los
  dos puede faltar, nunca ambos. Un mismo cliente no puede tener dos turnos superpuestos
  (`already_booked`).
- Cada comercio tiene un `bookingForm` (JSON) con reglas de teléfono/email y preguntas extra.
  `bookingDetailsSchema(form)` en `@nyspero/core` valida la reserva de ambos lados; las
  respuestas se guardan en el turno con el texto de la pregunta tal como se formuló.
  Cada turno tiene un `code` aleatorio de 6 caracteres (sin 0/O ni 1/I), único en la
  instalación.
- Los cierres son rangos de fechas (`date`..`endDate`, inclusive).
- El color de marca (`brandColor`) es hex y el fondo un `pageTheme` (`soft`, `aurora`,
  `cover`, `plain`, `dark`), convertido en variables CSS `--color-brand-*`.
- Logo y portada viven en `business_images` (`bytea`), así que un backup de la base respalda
  todo. El navegador redimensiona antes de subir (máx. 1600×900) y el servidor verifica la
  firma del archivo.

## Disponibilidad y reservas

`packages/core/src/availability.ts` convierte horarios en starts libres; es puro y está
completamente testeado. `apps/server/src/lib/schedules.ts` carga lo necesario de la base:

1. Horarios semanales propios de cada recurso, o los del comercio.
2. Menos días cerrados (generales o por recurso) y turnos confirmados.
3. Horarios de inicio cada `slotIntervalMin` desde el comienzo de cada rango donde entra el
   servicio completo, respetando el aviso mínimo y la ventana de reserva.

Los feriados se calculan al vuelo con `date-holidays` para el país del comercio
(`apps/server/src/lib/holidays.ts`), así que no hay que importarlos cada año.
Con `closedOnHolidays` activo, cada feriado es día cerrado salvo `holiday_overrides`; con
desactivado, solo cierran las fechas listadas.

Un comercio sin profesionales usa un único horario (`resourceId: null`). "Cualquiera
disponible" une a todos los recursos que ofrecen el servicio y al reservar elige el que
menos turnos tiene ese día.

La reserva corre en una transacción que primero toma un advisory lock de PostgreSQL para el
comercio (`pg_advisory_xact_lock`), recalcula el horario e inserta el turno. Las reservas del
mismo comercio se encolan, así que dos personas nunca pueden tomar el mismo horario, incluso
con varios servidores. Los precios se guardan en unidades menores con decimales fijos por
moneda (`money.ts`), nunca desde el `Intl` del navegador.

## Próximos pasos

- **Outbox**: tabla de emails pendientes procesada por un loop dentro del mismo proceso, para
  confirmaciones y recordatorios.
- **OAuth** para el servidor MCP, para conectarse desde Claude.ai o ChatGPT en un clic.

Las decisiones principales están en [`docs/adr`](adr/); el origen y el alcance del fork en
[ADR 0007](adr/0007-nyspero-fork.md) y [PLAN-NYSPERO.md](../PLAN-NYSPERO.md).
