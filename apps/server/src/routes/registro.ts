import { Hono } from "hono";
import { clientIp, networkKey } from "../lib/client-ip.ts";
import { type AppEnv, apiError, assertApex, type Deps, parseBody } from "../lib/http.ts";
import { createRateLimiter } from "../lib/rate-limit.ts";
import { registerCommerce, registroSchema, slugAvailability } from "../lib/registration.ts";
import { normalizeHost } from "../lib/tenant.ts";

const HOUR = 60 * 60_000;

/** Registro self-service y catálogo público: sólo en el apex, nunca en un host de tenant. */
export function registroRoutes({ db, auth, config, subscriptions }: Deps) {
  // Pocas cuentas por red y por correo: impide llenar la base y quemar el trial en masa.
  const perIp = createRateLimiter({ max: 10, windowMs: HOUR });
  const perEmail = createRateLimiter({ max: 3, windowMs: HOUR });
  // El slug es el tenant que se está creando: evita reintentos masivos sobre un mismo nombre.
  const perSlug = createRateLimiter({ max: 10, windowMs: HOUR });

  const registro = new Hono<AppEnv>().post("/", async (c) => {
    assertApex(c);
    const ip = networkKey(clientIp(c, config.trustProxy)) ?? "unknown";
    if (!perIp(ip)) throw apiError(429, "too_many_requests");
    const input = await parseBody(c, registroSchema);
    if (!perEmail(input.email) || !perSlug(input.slug)) throw apiError(429, "too_many_requests");
    const { business } = await registerCommerce({
      db,
      auth,
      config,
      subscriptions,
      input,
      signInContext: c,
    });
    const appDomain = normalizeHost(config.appDomain) ?? "nyspero.com.ar";
    return c.json({ url: `https://${business.slug}.${appDomain}/admin?onboarding=1` }, 201);
  });

  return registro;
}

/** Consultas públicas del apex para el formulario de registro y la página de planes. */
export function saasPublicRoutes({ db, config, subscriptions }: Deps) {
  return new Hono<AppEnv>()
    .get("/slug-disponible", async (c) => {
      assertApex(c);
      const slug = (c.req.query("slug") ?? "").trim().toLowerCase();
      return c.json({ disponible: (await slugAvailability(db, config, slug)) === null });
    })
    .get("/planes", async (c) => {
      assertApex(c);
      const rows = await subscriptions.activePlans();
      return c.json({ plans: rows.map((plan) => ({ ...plan, currency: "ARS" })) });
    });
}
