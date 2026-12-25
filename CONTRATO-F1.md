# Contrato F1 — Multi-tenant por host (despacho inmediato)

**Orquestador:** sesión principal. **Modelo ejecutor:** `opencode-go/hy4-flash`.
**Orden:** la puerta de F0 (lint/typecheck/test/build) debe estar verde antes de despachar.

## Contratos fijos (los agentes no los renegocian)

### `apps/server/src/lib/tenant.ts` (nuevo, dueño Server & Data)

```ts
export type HostContext = { hostBusiness: Business | null; requestOrigin: string; host: string };
export async function resolveTenantByHost(
  db: Db,
  host: string,
  appDomain: string,
): Promise<HostContext>;
```

- Normaliza `host` (minúsculas, sin puerto), rechaza IP y caracteres inválidos.
- Apex `appDomain` y `www.appDomain` → `hostBusiness = null`, `requestOrigin = https://{host}`.
- `{slug}.appDomain` → `businesses WHERE slug = slug AND activa = true`; si no existe → 404.
- Otro host → `domains JOIN businesses WHERE hostname = host AND domains.estado = 'activo' AND businesses.activa = true`; si no existe → 404.
- Caché corta (30 s) con invalidación al cambiar `activa`/estado de dominio.

### Middleware en `apps/server/src/app.ts`

- `c.set("hostBusiness", ctx.hostBusiness)`, `c.set("requestOrigin", ctx.requestOrigin)` antes de cualquier ruta.
- Host desconocido → 404 JSON `{ error: { code: "not_found" } }`.

### Validaciones cruzadas (dueño Server & Data)

- `lib/access.ts`: `findBusinessWithAccess` y `findBusinessForKey` exigen `business.id === hostBusiness.id`, si no → 404.
- `routes/public.ts`: `findBusiness` resuelve por `hostBusiness` cuando el host no es apex; en apex mantiene `/{slug}` por compatibilidad.
- `apps/server/src/auth.ts` + `config.ts`: `trustedOrigins` dinámico desde `businesses`/`domains` activos; `APP_DOMAIN` ya disponible desde F0.
- Links (invitaciones, reset, emails, wa.me, Google Calendar `returnOrigin`, MCP) usan `requestOrigin`, nunca `config.appUrl` fijo.

### Tabla `domains` (migración Drizzle)

`id`, `business_id` FK, `hostname` único, `es_principal`, `estado` (`pendiente_dns|verificando|activo|error|revocado`), `ssl_status`, `cf_hostname_id`, `verification_record`, `verified_at`, `created_at`, `updated_at`.
F1 solo crea la tabla y su resolución; **la API de Cloudflare va en F1b**.

### Perímetros del despacho F1

| Agente        | Archivos exclusivos                                                                                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server & Data | `apps/server/src/lib/tenant.ts`, `apps/server/src/app.ts`, `apps/server/src/auth.ts`, `apps/server/src/config.ts`, `apps/server/src/lib/access.ts`, `apps/server/src/routes/public.ts`, migración de `domains`, `apps/server/src/lib/*.ts` que generen links |
| Web & Brand   | `apps/web/src/router.tsx`, `apps/web/src/routes/auth.tsx`, `apps/web/src/lib/{api,session,brand}.ts`, vistas apex vs tenant                                                                                                                                  |
| QA            | `apps/server/test/tenant-host.test.ts` (nuevo), `apps/server/test/tenant-isolation.test.ts` (nuevo)                                                                                                                                                          |

### Criterios de aceptación F1

1. Dos comercios A/B en subdominios distintos: A no lee ni modifica datos de B, ni por ID directo ni por API key.
2. Host inexistente o comercio inactivo → 404.
3. Sesión/token de A rechazado en el host de B.
4. Todos los links generados apuntan al host correcto.
5. `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` verdes.
