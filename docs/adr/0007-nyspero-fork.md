# 7. Fork de Nyspero sobre OpenTurnly v1.5.1

- Estado: aceptado
- Fecha: 2026-12-25
- Supersede el alcance de producto de [ADR 3](0003-multiple-businesses-per-install.md) en lo relativo al alta de comercios y al acceso por host; conserva [ADR 1](0001-typescript-single-container.md), [ADR 5](0005-postgresql.md) y [ADR 6](0006-license-mit.md).

## Contexto

OpenTurnly v1.5.1 (MIT) ya resuelve la base técnica: multi-negocio con `business_id` en todas
las tablas de negocio, agenda, disponibilidad, seña opcional con Mercado Pago, WhatsApp Cloud
API, SMTP, Twilio, Google Calendar/Meet, workflows, MCP por negocio y apps móviles.

Nyspero es un producto SaaS argentino dirigido a comercios de servicios, con facturación en
ARS, `es-AR`, `America/Argentina/Buenos_Aires`, registro self-service, subdominios
`{slug}.nyspero.com.ar`, dominios propios verificados y una consola de superadministración.
Los ADR 0001 a 0006 son historia del proyecto base y se conservan intactos, sin reescribir ni
borrar su texto.

## Decisión

1. **Fork, no reescritura**: se parte de `sarrazola/openturnly` v1.5.1 y se evoluciona en la rama `nyspero-mvp`, sin hacer push al repositorio de origen.
2. **Rebrand F0**: nombre `Nyspero`, paquetes `@nyspero/*`, dominio `nyspero.com.ar`, copy e i18n `es-AR`, precios ARS y zona horaria de Argentina por defecto.
3. **Aislamiento multi-tenant por host** (F1/F1b/F3): `businessId` derivado del `Host` resuelto (subdominio o dominio propio activo) o de la sesión/API key validada contra ese host, más RLS PostgreSQL con rol de runtime `NOBYPASSRLS`. Nunca se acepta `businessId` de body, query ni header editable.
4. **Comercialización SaaS** (F2): alta self-service en el apex, trial de 14 días, planes y medición de uso, cobro de planes con Mercado Pago y suspensión/reactivación desde superadmin.
5. **Canales por defecto para Argentina** (F4): `wa.me` prellenado sin costo por mensaje como canal inicial y Resend para email transaccional; se conservan WhatsApp Cloud API, SMTP, Twilio, Mercado Pago y Google Calendar/Meet como integraciones reales.
6. **Licencia y atribución**: se mantiene MIT (ADR 6). El texto y el aviso de copyright de OpenTurnly en `LICENSE` no se modifican; se agrega `NOTICE` con atribución explícita y una línea visible en `README.md`.

## Consecuencias

- Se hereda una base probada y se concentran los cambios en el resolvedor de host, el SaaS comercial, RLS y la marca, según [PLAN-NYSPERO.md](../../PLAN-NYSPERO.md).
- Las rutas, claves, cabeceras e identificadores técnicos heredados se mantienen mientras se integran las fases F0–F5, para no romper procedimientos válidos; los cambios de contrato se documentan en `CHANGELOG.md`.
- MIT permite el uso comercial cerrado siempre que se conserve la atribución; eso habilita el modelo SaaS de Nyspero sin relicenciar.
- La documentación histórica y los ADR anteriores quedan como registro del origen y no se reescriben.
