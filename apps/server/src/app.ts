import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { checkSlug } from "@nyspero/core";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { openOwnerDb, runWithTenant } from "./db/client.ts";
import { domains } from "./db/schema.ts";
import { createAutomations, type DefaultAccountMeter } from "./lib/automations.ts";
import { createBookingGuard } from "./lib/booking-guard.ts";
import { createCalendarSync } from "./lib/calendar-sync.ts";
import { clientIp, hasProxyHeaders, networkKey, withClientIp } from "./lib/client-ip.ts";
import { createEmail } from "./lib/email.ts";
import type { AppEnv, Deps } from "./lib/http.ts";
import { createMessages } from "./lib/messages.ts";
import { createNotifications } from "./lib/notifications.ts";
import { RESET_REQUESTED } from "./lib/password-reset.ts";
import { createPayments } from "./lib/payments.ts";
import { type PushProvider, pushProviderFromConfig } from "./lib/push.ts";
import { createRateLimiter } from "./lib/rate-limit.ts";
import { reconcileDomains } from "./lib/reconcile-domains.ts";
import { logForBusiness } from "./lib/rls.ts";
import { createSms } from "./lib/sms.ts";
import { createSubscriptionBilling } from "./lib/subscription-billing.ts";
import { createSubscriptions } from "./lib/subscriptions.ts";
import { normalizeHost, resolveTenantByHost } from "./lib/tenant.ts";
import { createWhatsapp } from "./lib/whatsapp.ts";
import { businessRoutes } from "./routes/businesses.ts";
import { calendarAccountRoutes, googleConsentRoutes } from "./routes/calendar.ts";
import { channelRoutes } from "./routes/channels.ts";
import { deliveryRoutes } from "./routes/deliveries.ts";
import { invitationRoutes } from "./routes/invitations.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { meRoutes } from "./routes/me.ts";
import { metaRoutes } from "./routes/meta.ts";
import { mobileRoutes } from "./routes/mobile.ts";
import { paymentWebhookRoutes } from "./routes/payments.ts";
import { publicRoutes } from "./routes/public.ts";
import { registroRoutes, saasPublicRoutes } from "./routes/registro.ts";
import { businessScopedRoutes } from "./routes/scoped.ts";
import { setupRoutes } from "./routes/setup.ts";
import { smsWebhookRoutes } from "./routes/sms.ts";
import { subscriptionWebhookRoutes } from "./routes/subscription-billing.ts";
import { superadminRoutes } from "./routes/superadmin.ts";
import { surveyPublicRoutes } from "./routes/surveys.ts";
import { whatsappWebhookRoutes } from "./routes/whatsapp.ts";

const HOUR = 60 * 60_000;

export function createApp({
  db,
  auth,
  config,
  push = pushProviderFromConfig(config),
  meter = null,
}: Pick<Deps, "db" | "auth" | "config"> & {
  /** Delivers notifications to the phone apps; by default, what PUSH_PROVIDER says. */
  push?: PushProvider | null;
  /** Holds back and counts messages on the install's own accounts; none: they all go out. */
  meter?: DefaultAccountMeter | null;
}) {
  const guard = createBookingGuard({ db, secret: config.secret, settings: config.bookingGuard });
  const whatsapp = createWhatsapp({ db, config });
  const email = createEmail({ db, config });
  const sms = createSms({ db, config });
  const notifications = createNotifications({ db, push });
  const calendar = createCalendarSync({ db, config });
  const payments = createPayments({
    db,
    config,
    onConfirmed: async (appointmentId) => {
      await calendar.appointmentChanged(appointmentId);
      await automations.emit(appointmentId, "created");
      await notifications.appointmentBooked(appointmentId, null);
    },
  });
  const automations = createAutomations({
    db,
    config,
    whatsapp,
    email,
    sms,
    payments,
    calendar,
    meter,
  });
  const messages = createMessages({ db, email });
  const subscriptions = createSubscriptions({ db });
  const subscriptionBilling = createSubscriptionBilling({ db, config });
  const deps: Deps = {
    db,
    auth,
    config,
    subscriptions,
    subscriptionBilling,
    guard,
    automations,
    whatsapp,
    email,
    sms,
    payments,
    notifications,
    calendar,
  };
  // Solo para resolver un dominio propio antes de conocer el tenant (domains tiene FORCE RLS).
  // El lookup de hostname -> business_id corre con el owner; el resto de la resolución
  // sigue usando db (nyspero_app) dentro de runWithTenant, conservando la caché por Db.
  const bootstrapDb =
    config.databaseMigrateUrl && config.databaseMigrateUrl !== config.databaseUrl
      ? openOwnerDb(config.databaseMigrateUrl)
      : null;
  const resolveHost = async (host: string) => {
    const options = { appUrl: config.appUrl, isProduction: config.isProduction };
    try {
      return await resolveTenantByHost(db, host, config.appDomain, options);
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status !== 404 || !bootstrapDb) throw error;
      const [domain] = await bootstrapDb
        .select({ businessId: domains.businessId })
        .from(domains)
        .where(and(eq(domains.hostname, normalizeHost(host) ?? ""), eq(domains.estado, "activo")))
        .limit(1)
        .catch(() => []);
      if (!domain) throw error;
      return runWithTenant(domain.businessId, () =>
        resolveTenantByHost(db, host, config.appDomain, options),
      );
    }
  };
  const app = new Hono<AppEnv>();

  if (!config.isProduction && process.env.NODE_ENV !== "test") app.use(logger());
  // Runs after secureHeaders on the way out. A booking page (/<slug>) opened with ?embed can
  // be shown inside any website, by embed.js or a plain iframe; every other page, the admin
  // above all, stays unframeable. embed.js is loaded by those websites, from any origin.
  app.use(async (c, next) => {
    await next();
    if (c.req.path === "/embed.js") {
      c.res.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      c.res.headers.set("Cache-Control", "public, max-age=3600");
    } else if (c.req.query("embed") !== undefined && isBookingPagePath(c.req.path)) {
      c.res.headers.delete("X-Frame-Options");
      c.res.headers.set("Content-Security-Policy", "frame-ancestors *");
    }
  });
  app.use(secureHeaders());

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    logForBusiness("error", "request_failed", c.get("hostBusiness")?.id, {
      path: c.req.path,
      error: err instanceof Error ? err.message : String(err),
    });
    return c.json({ error: { code: "internal_error" } }, 500);
  });

  // Resolves the tenant from Host before any route: unknown or suspended hosts get 404.
  app.use(async (c, next) => {
    let host = c.req.header("host");
    if (!host) {
      try {
        host = new URL(c.req.url).host;
      } catch {
        host = "";
      }
    }
    const ctx = await resolveHost(host ?? "");
    c.set("hostBusiness", ctx.hostBusiness);
    c.set("requestOrigin", ctx.requestOrigin);
    c.set("host", ctx.host);
    await runWithTenant(ctx.hostBusiness?.id ?? null, () => next());
  });

  /** Public tenant info for the web app to pick apex vs tenant branding and routes. */
  app.get("/api/host", (c) => {
    const business = c.get("hostBusiness");
    return c.json({
      slug: business?.slug ?? null,
      name: business?.name ?? null,
      origin: c.get("requestOrigin"),
      isApex: business === null,
    });
  });

  app.get("/api/health", async (c) => {
    try {
      await db.execute(sql`select 1`);
      return c.json({ ok: true, db: "ok" });
    } catch (error) {
      logForBusiness("error", "health_db_down", c.get("hostBusiness")?.id, {
        error: error instanceof Error ? error.message : String(error),
      });
      return c.json({ ok: false, db: "error" }, 503);
    }
  });

  // Dokploy invokes this every 15 min; the internal key is JOB_SECRET or the install's secret.
  app.post("/api/jobs/reconcile", async (c) => {
    const expected = process.env.JOB_SECRET || config.secret;
    const given = c.req.header("x-nyspero-job-key") ?? "";
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return c.json({ error: { code: "unauthorized" } }, 401);
    }
    const summary = await reconcileDomains(db, config, auth.invalidateTrustedOrigins);
    return c.json({ ok: true, ...summary });
  });

  // Forgotten-password emails: a few per address and per network an hour, so the form can't
  // flood someone's inbox. Past the address's limit the answer stays the same, so it says
  // nothing about which addresses have an account.
  const resetsPerAddress = createRateLimiter({ max: 3, windowMs: HOUR });
  const resetsPerNetwork = createRateLimiter({ max: 10, windowMs: HOUR });
  app.post("/api/auth/request-password-reset", async (c, next) => {
    if (!resetsPerNetwork(networkKey(clientIp(c, config.trustProxy)) ?? "unknown")) {
      return c.json({ error: { code: "too_many_reset_requests" } }, 429);
    }
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => null)) as { email?: unknown } | null;
    const address = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (address && !resetsPerAddress(address)) return c.json(RESET_REQUESTED);
    await next();
  });

  // Accounts are only created through /api/setup and invitations.
  app.all("/api/auth/sign-up/*", (c) => c.json({ error: { code: "signup_disabled" } }, 403));
  // Límite por tenant (además del de IP): un ataque a un comercio no bloquea a los demás.
  const authPerTenant = createRateLimiter({ max: 60, windowMs: HOUR });
  const authPerTenantAndIp = createRateLimiter({ max: 30, windowMs: HOUR });
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const tenant = c.get("hostBusiness")?.id ?? "apex";
    const ip = networkKey(clientIp(c, config.trustProxy)) ?? "unknown";
    if (!authPerTenant(tenant) || !authPerTenantAndIp(`${tenant}:${ip}`)) {
      logForBusiness("warn", "auth_rate_limited", c.get("hostBusiness")?.id);
      return c.json({ error: { code: "too_many_requests" } }, 429);
    }
    return auth.handler(withClientIp(c, config.trustProxy));
  });

  // Changes made with the session cookie must come from this install's own pages, so another
  // site can't act for someone signed in here (CSRF), even a neighbour on the same domain
  // that the cookie's SameSite lets through. Requests without the cookie (access keys, the
  // public booking API) prove nothing by their origin and are left alone.
  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    const writes = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    if (
      writes &&
      origin &&
      c.req.header("cookie") &&
      !c.req.path.startsWith("/api/public/") &&
      !(await auth.isTrustedOrigin(origin))
    ) {
      return c.json({ error: { code: "forbidden_origin" } }, 403);
    }
    await next();
  });

  app.use("/api/*", async (c, next) => {
    if (!config.trustProxy && hasProxyHeaders(c)) guard.noteProxyHeaders();
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set("user", session?.user ?? null);
    await next();
  });

  app.route("/api/setup", setupRoutes(deps));
  app.route("/api/registro", registroRoutes(deps));
  app.route("/api", saasPublicRoutes(deps));
  app.route("/api/superadmin", superadminRoutes(deps));
  app.route("/api/me/calendar", calendarAccountRoutes(deps));
  app.route("/api/me", meRoutes(deps));
  app.route("/api/integrations/google", googleConsentRoutes(deps));
  app.route("/api/mobile", mobileRoutes(deps));
  app.route("/api/meta", metaRoutes());
  app.route("/api/businesses", businessRoutes(deps));
  app.route("/api/businesses/:businessId", businessScopedRoutes(deps));
  app.route("/api/channels", channelRoutes(deps));
  app.route("/api/deliveries", deliveryRoutes(deps));
  app.route("/api/invitations", invitationRoutes(deps));
  app.route("/api/public/whatsapp", whatsappWebhookRoutes(deps));
  app.route("/api/public/sms", smsWebhookRoutes(deps));
  app.route("/api/public/payments", paymentWebhookRoutes(deps));
  app.route("/api/webhooks", subscriptionWebhookRoutes(deps));
  app.route("/api/public/surveys", surveyPublicRoutes(deps));
  app.route("/api/public", publicRoutes(deps));
  app.all("/api/*", (c) => c.json({ error: { code: "not_found" } }, 404));
  // Each business's MCP server for AI agents; its tools call this same app.
  app.route(
    "/",
    mcpRoutes(deps, (request) => Promise.resolve(app.fetch(request))),
  );

  serveWebApp(app, config.webDistDir);
  // Campañas programadas y entregas de email pendientes; unref no bloquea el cierre.
  if (process.env.NODE_ENV !== "test") {
    const messageTimer = setInterval(() => {
      messages.deliverDue(Date.now(), 25).catch((error) => {
        console.error("messages: could not deliver due", error);
      });
    }, 60_000);
    messageTimer.unref();
  }
  // The server starts the automations loop; tests drive it step by step.
  return Object.assign(app, { automations });
}

/**
 * "/studio-central", or one of its booking links ("/studio-central/clientes"): a booking page,
 * never an app page like /admin or /<slug>/login.
 */
function isBookingPagePath(pathname: string) {
  const match = /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (match?.[1] === undefined || checkSlug(match[1]) !== null) return false;
  return match[2] === undefined || checkSlug(match[2]) === null;
}

/** Serves the built React app. Any unknown path gets index.html so client routing works. */
function serveWebApp(app: Hono<AppEnv>, distDir: string) {
  const indexFile = path.join(distDir, "index.html");
  if (!existsSync(indexFile)) return;
  const indexHtml = readFileSync(indexFile, "utf8");

  app.use(
    "/assets/*",
    serveStatic({
      root: distDir,
      onFound: (_path, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
    }),
  );
  app.use("*", serveStatic({ root: distDir }));
  app.get("*", (c) => c.html(indexHtml));
}
