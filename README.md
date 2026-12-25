<div align="center">

# Nyspero

**SaaS multi-tenant de turnos para comercios de servicios argentinos.**

Nyspero nace como fork de OpenTurnly v1.5.1 (MIT): peluquerías, barberías, consultorios,
estéticas, canchas y comercios de servicios publican su página de reservas, cobran en pesos
argentinos (ARS) y gestionan su agenda desde `{slug}.nyspero.com.ar` o desde su propio dominio.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>

**Atribución MIT:** Nyspero se basa en [OpenTurnly](https://github.com/sarrazola/openturnly) v1.5.1,
bajo licencia MIT, Copyright (c) 2026 Juan Pablo Ortiz and OpenTurnly contributors. El texto
original de la licencia se conserva intacto en [LICENSE](LICENSE) y el aviso en [NOTICE](NOTICE).

## Por qué Nyspero

- **Pensado para Argentina**: precios en ARS, zona horaria `America/Argentina/Buenos_Aires` e
  interfaz en español `es-AR` por defecto.
- **Tu comercio en su propio host**: cada negocio tiene `{slug}.nyspero.com.ar` y puede verificar
  un dominio propio, con acceso aislado por host.
- **Seña opcional con Mercado Pago Argentina**: el dinero va directo a la cuenta del comercio,
  sin que Nyspero retenga fondos.
- **Avisos listos para usar**: enlaces `wa.me` prellenados sin costo por mensaje, email
  transaccional con Resend y, como opción avanzada, WhatsApp Cloud API, SMTP y Twilio.
- **Agenda conectada**: Google Calendar y Google Meet por profesional, workflows con webhooks
  firmados y un servidor MCP por comercio para agentes de IA.
- **Autohospedable o SaaS**: podés correrlo en Docker con tus propios datos o usarlo como
  plataforma multi-tenant.

## Pantallas

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/booking-page.png" alt="Página de reservas de un comercio, con servicios, duración y precio en ARS"></td>
    <td width="50%"><img src="docs/screenshots/booking-time.png" alt="Elección de día y horario disponible en la página de reservas"></td>
  </tr>
  <tr>
    <td align="center">Página de reservas</td>
    <td align="center">Elección de día y horario</td>
  </tr>
</table>

<img src="docs/screenshots/agenda.png" alt="Calendario de administración, una semana de turnos por profesional">
<p align="center">Agenda donde el comercio ve y gestiona sus turnos</p>

## Cómo funciona

1. En el apex `nyspero.com.ar` se crea la **cuenta de propietario** y cada comercio se registra
   por su cuenta, con un trial de 14 días.
2. Cada comercio recibe su página pública en `{slug}.nyspero.com.ar`, o en su dominio propio
   una vez verificado.
3. Configura **servicios** (con precio en ARS y seña opcional), **profesionales** y **horarios**.
4. Los clientes reservan sin crear cuenta, reciben un código de gestión y pueden recibir avisos
   por `wa.me`, email o WhatsApp.
5. El equipo accede a `{slug}.nyspero.com.ar/login`: administradores gestionan el comercio y
   profesionales ven su propia agenda.
6. Opcionalmente conecta **agentes de IA** en `{slug}.nyspero.com.ar/mcp` con claves con prefijo
   `ny_` desde Configuración → Integraciones (MCP), ver [docs/mcp.md](docs/mcp.md), y
   **workflows** que envían datos de turnos a otros sistemas, ver [docs/workflows.md](docs/workflows.md).

## Inicio rápido

### Desde el código (desarrollo)

Necesitás **Node.js >= 24** y npm.

```bash
npm ci
npm run dev
```

Abrí <http://localhost:5173> y creá la cuenta de propietario. Sin `DATABASE_URL`, el entorno de
desarrollo usa PGlite embebido en `./data/pglite`. Para usar PostgreSQL propio, definí
`DATABASE_URL` en un `.env` en la raíz (ver [`.env.example`](.env.example)).

### Con Docker

Necesitás [Docker](https://docs.docker.com/get-docker/) con Docker Compose.

```bash
git clone https://github.com/yonyrmz/nyspero.git
cd nyspero
cp .env.example .env   # definí APP_URL y un POSTGRES_PASSWORD fuerte
docker compose up -d
```

Abrí <http://localhost:3000> y creá la cuenta de propietario. El compose levanta el servicio
`nyspero` y el servicio `nyspero-db` (PostgreSQL 18), con los volúmenes `nyspero-data` para el
secreto de sesión y `nyspero-db-data` para la base. El puerto del host se define con
`NYSPERO_PORT` (3000 por defecto). La URL del repo es la prevista para el fork; si todavía no
está publicada, cloná tu copia local del proyecto.

Para poner Nyspero online con HTTPS, dominios propios, backups y actualizaciones, leé
[docs/self-hosting.md](docs/self-hosting.md) o la
[guía paso a paso en una VM de Azure](docs/deploy-azure.md).

## Configuración

| Variable                   | Valor por defecto              | Descripción                                                                                             |
| -------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `APP_URL`                  | `http://localhost:3000`        | URL pública del apex. Se usa en links de invitación y de reservas.                                      |
| `APP_DOMAIN`               | opcional                       | Dominio base para los subdominios de comercios, por ejemplo `nyspero.com.ar` (`{slug}.nyspero.com.ar`). |
| `NYSPERO_PORT`             | `3000`                         | Puerto publicado en el host por `docker-compose.yml`.                                                   |
| `POSTGRES_PASSWORD`        | `nyspero`                      | Contraseña del PostgreSQL incluido. Definila antes del primer arranque.                                 |
| `DATABASE_URL`             | la arma `docker-compose.yml`   | URL de conexión si usás tu propio servidor PostgreSQL.                                                  |
| `SECRET`                   | generada en el primer arranque | Firma las sesiones y cifra credenciales. Se guarda en `/data` si no la definís.                         |
| `WEBHOOKS_ALLOW_PRIVATE`   | `false`                        | Permite que los workflows posteen a direcciones de tu red interna.                                      |
| `TRUST_PROXY`              | `false`                        | Ponelo en `true` detrás de un reverse proxy o Cloudflare Tunnel para usar la IP real del visitante.     |
| `DATA_DIR`                 | `/data`                        | Dónde se guarda el secreto generado (y PGlite en desarrollo).                                           |
| `RESEND_API_KEY`           | vacía                          | Clave de Resend para email transaccional; `EMAIL_FROM=nyspero@send.nyspero.com.ar`.                     |
| `MERCADOPAGO_ACCESS_TOKEN` | vacía                          | Fallback de Mercado Pago; cada comercio puede conectar su propia cuenta desde el panel.                 |

## Funcionalidades

- **Página de reservas** por comercio con logo, portada, color de marca y preguntas propias, en
  español e inglés: servicios agrupados por categoría con búsqueda, profesionales con foto y código
  QR para imprimir. Los clientes reservan sin cuenta y reciben un código. También se inserta en
  otro sitio con `data-nyspero` o se abre desde un botón flotante ([docs/embed.md](docs/embed.md)).
- **Agenda** con vistas de día, semana, mes y lista, carga y reprogramación de turnos,
  no-shows y exportación a Excel/CSV.
- **Ventas y cobro**: cobro de turnos o venta en mostrador, con descuentos, propinas por
  profesional, pagos divididos y señas; anulación y exportación.
- **Seña opcional con Mercado Pago Argentina**: seña o pago total a la cuenta propia de cada
  comercio, en ARS, con reserva de horario, confirmación idempotente y reembolsos
  ([docs/payments.md](docs/payments.md)).
- **Avisos**: `wa.me` prellenado por defecto y email con Resend, además de WhatsApp Cloud API,
  SMTP y Twilio como integraciones configurables ([docs/whatsapp.md](docs/whatsapp.md),
  [docs/email.md](docs/email.md), [docs/sms.md](docs/sms.md)).
- **Google Calendar y Google Meet** por profesional, con eventos creados en el calendario de
  cada comercio ([docs/google-calendar.md](docs/google-calendar.md)).
- **Agentes de IA (MCP)**: un servidor por comercio con claves `ny_…` y herramientas de
  consulta y reserva ([docs/mcp.md](docs/mcp.md)).
- **Workflows**: envían datos del turno a cualquier sistema que acepte webhooks, con firma
  `X-Nyspero-Signature`, reintentos e historial ([docs/workflows.md](docs/workflows.md)).
- **Tarjetas de regalo, inventario, caja, reportes, clientes, sucursales, links de reserva,
  encuestas y apps nativas** para iPhone y Android ([docs/mobile.md](docs/mobile.md)).
- **Protección contra reservas falsas**: prueba de trabajo (ALTCHA) autohospedada, límites por
  red, teléfono y email, y freno ante picos, sin servicios de terceros.

Ver el [changelog](CHANGELOG.md) para los cambios de cada versión.

## Stack técnico

TypeScript en todo el proyecto. API [Hono](https://hono.dev) y app web
[React](https://react.dev) + [Vite](https://vite.dev) en un mismo proceso Node.js,
[PostgreSQL](https://www.postgresql.org) con [Drizzle ORM](https://orm.drizzle.team) y
[Better Auth](https://www.better-auth.com) para sesiones. Ver [docs/architecture.md](docs/architecture.md).

## Créditos

Los feriados provienen de [date-holidays](https://github.com/commenthol/date-holidays)
(ISC; datos de feriados CC-BY-3.0) y las reglas de teléfonos de
[libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) (MIT). La interfaz usa
la tipografía [Inter](https://rsms.me/inter/) (SIL Open Font License), servida por la propia
instalación.

## Documentación y plan

- [Plan de producto y fases Nyspero](PLAN-NYSPERO.md)
- [Plan multiagente](PLAN-MULTIAGENTE.md)
- [Guías técnicas](docs/)

## Contribuir

Se aceptan contribuciones: código, traducciones, documentación, reportes e ideas.
Leé [CONTRIBUTING.md](CONTRIBUTING.md) y [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Licencia

[MIT](LICENSE). Nyspero deriva de OpenTurnly v1.5.1 (MIT); podés usar, modificar, alojar y
vender el software siempre que conserves el aviso de copyright y el texto de la licencia.
Ver [NOTICE](NOTICE) y [ADR 0006](docs/adr/0006-license-mit.md).
