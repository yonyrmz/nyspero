import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { type Config, loadConfig } from "../src/config.ts";
import { openEmbeddedPostgres } from "../src/db/client.ts";
import { plans, subscriptions, superadminAudit } from "../src/db/schema.ts";
import { TEST_GUARD_SETTINGS, type TestApp, type TestClient } from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TEST_SECRET = "test-secret-that-is-long-enough-for-better-auth";
const MP_TOKEN = "APP_USR-test-token-for-billing-stub";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };

type MpRequest = {
  method: string;
  path: string;
  authorization: string | null;
  body: Record<string, unknown> | null;
};

type MpOrder = {
  id: string;
  status: string;
  external_reference?: string;
  checkout_url: string;
  init_point: string;
  total_amount?: string;
};

/**
 * Servidor HTTP local efímero que habla la API de Mercado Pago para planes.
 * El cliente del server hace requests HTTP reales acá; nunca sale a api.mercadopago.com.
 */
function startMercadoPagoStub() {
  const orders = new Map<string, MpOrder>();
  const requests: MpRequest[] = [];
  let seq = 0;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: Record<string, unknown> | null = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      requests.push({
        method: req.method ?? "",
        path: url.pathname,
        authorization: req.headers.authorization ?? null,
        body,
      });
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (req.headers.authorization !== `Bearer ${MP_TOKEN}`) {
        send(401, { message: "invalid access token" });
        return;
      }
      if (url.pathname === "/users/me") {
        send(200, { id: 123456, site_id: "MLA", nickname: "NYSPERO" });
        return;
      }
      if (
        (url.pathname === "/v1/orders" || url.pathname === "/checkout/preferences") &&
        req.method === "POST"
      ) {
        const id = `MP-ORD-${++seq}`;
        const checkoutUrl = `https://checkout.mercadopago.test/${id}`;
        const order: MpOrder = {
          id,
          status: "created",
          external_reference:
            typeof body?.external_reference === "string" ? body.external_reference : undefined,
          checkout_url: checkoutUrl,
          init_point: checkoutUrl,
          total_amount: typeof body?.total_amount === "string" ? body.total_amount : undefined,
        };
        orders.set(id, order);
        send(201, order);
        return;
      }
      const match = /^\/v1\/orders\/([^/]+)$/.exec(url.pathname);
      if (match) {
        const order = orders.get(match[1] ?? "");
        if (!order) {
          send(404, { message: "order not found" });
          return;
        }
        send(200, order);
        return;
      }
      send(404, { message: "not found" });
    });
  });

  return new Promise<{
    url: string;
    orders: Map<string, MpOrder>;
    requests: MpRequest[];
    reset: () => void;
    close: () => Promise<void>;
  }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("No se pudo abrir el stub de Mercado Pago"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        orders,
        requests,
        reset: () => {
          orders.clear();
          requests.length = 0;
          seq = 0;
        },
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

type MpStub = Awaited<ReturnType<typeof startMercadoPagoStub>>;
let mp: MpStub;
let originalFetch: typeof globalThis.fetch;

/** Impide que un fallo de configuración llegue a api.mercadopago.com de verdad. */
beforeAll(async () => {
  mp = await startMercadoPagoStub();
  originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!target.startsWith(mp.url)) {
      throw new Error(`Intento de salir al exterior desde el cliente de Mercado Pago: ${target}`);
    }
    return originalFetch(input, init);
  }) as typeof globalThis.fetch;
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await mp.close();
});

beforeEach(() => {
  mp.reset();
});

type BillingApp = TestApp & { config: Config };

async function makeBillingApp(options: { token?: string | null } = {}): Promise<BillingApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), "nyspero-billing-"));
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL,
    APP_DOMAIN,
    DATA_DIR: dataDir,
    SECRET: TEST_SECRET,
    MERCADOPAGO_API_URL: mp.url,
    MERCADOPAGO_ACCESS_TOKEN: options.token === undefined ? MP_TOKEN : (options.token ?? ""),
    MERCADOPAGO_WEBHOOK_SECRET: TEST_SECRET,
  });
  config.webDistDir = "/nonexistent";
  config.bookingGuard = TEST_GUARD_SETTINGS;
  const { db } = await openEmbeddedPostgres();
  const auth = createAuth({ db, config });
  const app = createApp({ db, auth, config, push: null, meter: null });
  return { app, db, auth, config, client: () => clientFor(app) };
}

/** Cliente con Host y Origin explícitos y cookie jar, sin simular aislamiento alguno. */
function clientFor(
  target: BillingApp | ReturnType<typeof createApp>,
  host = "localhost:3000",
): TestClient {
  const hono = "app" in target ? target.app : target;
  const cookies = new Map<string, string>();
  const origin = host === "localhost:3000" ? APP_URL : `https://${host}`;

  const request = async (
    method: string,
    requestPath: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<JsonResponse> => {
    const headers = new Headers({ host, origin, ...extraHeaders });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const res = await hono.request(`${APP_URL}${requestPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const setCookie of res.headers.getSetCookie()) {
      const pair = setCookie.split(";")[0] ?? "";
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value && !/max-age=0/i.test(setCookie)) cookies.set(name, value);
      else cookies.delete(name);
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  return {
    raw: async (method, requestPath, payload) =>
      hono.request(`${APP_URL}${requestPath}`, { method, body: payload }),
    get: (requestPath, extraHeaders) => request("GET", requestPath, undefined, extraHeaders),
    post: (requestPath, body = {}, extraHeaders) =>
      request("POST", requestPath, body, extraHeaders),
    patch: (requestPath, body) => request("PATCH", requestPath, body),
    put: (requestPath, body) => request("PUT", requestPath, body),
    delete: (requestPath) => request("DELETE", requestPath),
  };
}

/** Firma oficial de Mercado Pago: ts, v1 = HMAC-SHA256 sobre "ts:<ts>:<request-id>:<data.id>". */
function signWebhook(secret: string, paymentId: string, requestId = "req-test-1", ts?: number) {
  const timestamp = ts ?? Math.floor(Date.now() / 1000);
  const manifest = `ts:${timestamp}:${requestId}:${paymentId}`;
  const v1 = createHmac("sha256", secret).update(manifest).digest("hex");
  return {
    "x-signature": `ts=${timestamp},v1=${v1}`,
    "x-request-id": requestId,
  };
}

const webhookPath = "/api/webhooks/mercadopago/subscription";

async function subscriptionOf(app: BillingApp, businessId: string) {
  const [row] = await app.db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.businessId, businessId));
  return row ?? null;
}

async function auditsOf(app: BillingApp) {
  return app.db.select().from(superadminAudit);
}

async function planByCode(app: BillingApp, codigo: "pro") {
  const [row] = await app.db.select().from(plans).where(eq(plans.codigo, codigo));
  if (!row) throw new Error("Falta el plan pro en la base de pruebas");
  return row;
}

async function setupBusiness(app: BillingApp) {
  const email = "ana@barberianorte.com.ar";
  const password = "password-segura-123";
  const reg = await app.client().post("/api/registro", {
    nombre: "Barbería Norte",
    slug: "barberia-norte",
    email,
    password,
  });
  expect(reg.status, JSON.stringify(reg.body)).toBe(201);

  const tenant = clientFor(app, `barberia-norte.${APP_DOMAIN}`);
  const signIn = await tenant.post("/api/auth/sign-in/email", { email, password });
  expect(signIn.status, JSON.stringify(signIn.body)).toBe(200);
  const list = await tenant.get("/api/businesses");
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  const business = (list.body.businesses ?? [])[0] as {
    id: string;
    slug: string;
    name: string;
  };
  expect(business?.id).toBeTruthy();
  // Fija la suscripción trial inicial de forma honesta, leyendo el estado del commerce.
  expect((await tenant.get(`/api/businesses/${business.id}/subscription`)).status).toBe(200);
  return { owner: tenant, business };
}

describe("cobro de planes con Mercado Pago (F3)", () => {
  it("sin token devuelve 503 mercadopago_not_configured y no cambia el estado ni llama a la API", async () => {
    const previousEnvToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
    delete process.env.MERCADOPAGO_ACCESS_TOKEN;
    try {
      const app = await makeBillingApp({ token: null });
      const { owner, business } = await setupBusiness(app);
      const pro = await planByCode(app, "pro");
      const before = await subscriptionOf(app, business.id);
      const beforeAudits = await auditsOf(app);

      const res = await owner.post(`/api/businesses/${business.id}/subscription/plan`, {
        planId: pro.id,
      });
      expect(res.status).toBe(503);
      expect(res.body.error?.code).toBe("mercadopago_not_configured");

      const after = await subscriptionOf(app, business.id);
      expect(after).toEqual(before);
      expect(await auditsOf(app)).toEqual(beforeAudits);
      expect(mp.requests).toHaveLength(0);
    } finally {
      if (previousEnvToken !== undefined) process.env.MERCADOPAGO_ACCESS_TOKEN = previousEnvToken;
    }
  });

  it("crea la orden real contra el stub local, devuelve checkout ARS y guarda paymentReference", async () => {
    const app = await makeBillingApp();
    const { owner, business } = await setupBusiness(app);
    const pro = await planByCode(app, "pro");

    expect(
      (
        await app
          .client()
          .post(`/api/businesses/${business.id}/subscription/plan`, { planId: pro.id })
      ).status,
    ).toBe(401);

    const res = await owner.post(`/api/businesses/${business.id}/subscription/plan`, {
      planId: pro.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.currency).toBe("ARS");
    expect(Number(res.body.amountCents)).toBe(pro.precioMensualARS);
    expect(Number(res.body.amount)).toBe(25_000);
    expect(typeof res.body.checkoutUrl).toBe("string");
    expect(res.body.checkoutUrl).toMatch(/^https?:\/\//);

    expect(mp.requests.length).toBeGreaterThan(0);
    const create = mp.requests.find((r) => r.method === "POST");
    expect(create?.authorization).toBe(`Bearer ${MP_TOKEN}`);
    expect(create?.path).toMatch(/^\/(v1\/orders|checkout\/preferences)$/);

    const sub = await subscriptionOf(app, business.id);
    expect(sub?.paymentReference).toBeTruthy();
    expect(mp.orders.has(String(sub?.paymentReference))).toBe(true);
    expect(sub?.estado).not.toBe("activa");
  });

  it("el webhook firmado activa la suscripción con proximoCobro y auditoría; duplicado es idempotente", async () => {
    const app = await makeBillingApp();
    const { owner, business } = await setupBusiness(app);
    const pro = await planByCode(app, "pro");
    const checkout = await owner.post(`/api/businesses/${business.id}/subscription/plan`, {
      planId: pro.id,
    });
    expect(checkout.status, JSON.stringify(checkout.body)).toBe(200);
    const paymentId = (await subscriptionOf(app, business.id))?.paymentReference;
    expect(paymentId).toBeTruthy();

    const payload = {
      type: "payment",
      action: "payment.updated",
      data: { id: paymentId },
    };
    const webhook = app.client();
    const headers = signWebhook(app.config.secret, String(paymentId));
    const first = await webhook.post(webhookPath, payload, headers);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ ok: true, activated: true });

    const active = await subscriptionOf(app, business.id);
    expect(active?.estado).toBe("activa");
    expect(active?.planId).toBe(pro.id);
    expect(active?.paymentReference).toBe(paymentId);
    expect(active?.proximoCobro).toBeTruthy();
    const audits = await auditsOf(app);
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits)).toContain(business.id);

    // Reentrega del mismo webhook: no genera doble activación ni doble auditoría.
    const second = await webhook.post(
      webhookPath,
      payload,
      signWebhook(app.config.secret, String(paymentId), "req-test-2"),
    );
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body).toMatchObject({ ok: true, activated: false, duplicate: true });
    expect(await subscriptionOf(app, business.id)).toEqual(active);
    expect(await auditsOf(app)).toEqual(audits);
  });

  it("un webhook sin firma válida no activa la suscripción", async () => {
    const app = await makeBillingApp();
    const { owner, business } = await setupBusiness(app);
    const pro = await planByCode(app, "pro");
    await owner.post(`/api/businesses/${business.id}/subscription/plan`, { planId: pro.id });
    const paymentId = (await subscriptionOf(app, business.id))?.paymentReference;
    const before = await subscriptionOf(app, business.id);
    const beforeAudits = await auditsOf(app);

    const webhook = app.client();
    const unsigned = await webhook.post(webhookPath, { type: "payment", data: { id: paymentId } });
    expect([401, 403]).toContain(unsigned.status);

    const bad = await webhook.post(
      webhookPath,
      { type: "payment", data: { id: paymentId } },
      signWebhook("firma-incorrecta", String(paymentId)),
    );
    expect([401, 403]).toContain(bad.status);

    expect(await subscriptionOf(app, business.id)).toEqual(before);
    expect(await auditsOf(app)).toEqual(beforeAudits);
  });
});
