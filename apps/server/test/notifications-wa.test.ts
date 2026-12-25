import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { addDays, todayIn, weekdayOf } from "@nyspero/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { type Config, loadConfig } from "../src/config.ts";
import { openEmbeddedPostgres } from "../src/db/client.ts";
import {
  appointments,
  automationDeliveries,
  type Customer,
  customers,
  domains,
} from "../src/db/schema.ts";
import { newBookingCode } from "../src/lib/codes.ts";
import {
  createBusiness,
  setUpOwner,
  solveProof,
  TEST_GUARD_SETTINGS,
  type TestClient,
} from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TZ = "America/Argentina/Buenos_Aires";
const TEST_SECRET = "test-secret-that-is-long-enough-for-better-auth";
const RESEND_KEY = "re_test_local_stub";
const EMAIL_FROM = "nyspero@send.nyspero.com.ar";
const API_TOKEN = "cf-test-token";
const ZONE_ID = "zone-test";
const FALLBACK_HOSTNAME = "fallback.nyspero.com.ar";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };

type HttpRequest = {
  method: string;
  path: string;
  authorization: string | null;
  body: Record<string, unknown> | null;
};

const readBody = (raw: string): Record<string, unknown> | null => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const listen = (server: Server) =>
  new Promise<string>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("No se pudo abrir el stub HTTP local"));
        return;
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });

/** Stub HTTP local que habla el contrato de Resend: POST /emails con Bearer. */
function startResendStub() {
  const requests: HttpRequest[] = [];
  let seq = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = readBody(Buffer.concat(chunks).toString("utf8"));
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
      if (req.headers.authorization !== `Bearer ${RESEND_KEY}`) {
        send(401, { name: "validation_error", message: "Invalid API key", statusCode: 401 });
        return;
      }
      if (url.pathname === "/emails" && req.method === "POST") {
        send(201, { id: `resend-${++seq}` });
        return;
      }
      send(404, { message: "Not found", statusCode: 404 });
    });
  });
  return listen(server).then((url) => ({
    url,
    requests,
    reset: () => {
      requests.length = 0;
      seq = 0;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  }));
}

type CfRecord = {
  id: string;
  hostname: string;
  status: string;
  verification_status: string;
  ownership_verification: { type: string; name: string; value: string };
  ssl: {
    status: string;
    method: string;
    type: string;
    validation_records: Array<{ type: string; name: string; value: string; status: string }>;
  };
};

/** Stub HTTP local de Cloudflare Custom Hostnames, igual al de domains.test.ts. */
function startCloudflareStub() {
  const records = new Map<string, CfRecord>();
  const requests: HttpRequest[] = [];
  let seq = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = readBody(Buffer.concat(chunks).toString("utf8"));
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
      if (req.headers.authorization !== `Bearer ${API_TOKEN}`) {
        send(401, { success: false, errors: [{ code: 1000, message: "Invalid token" }] });
        return;
      }
      const base = `/zones/${ZONE_ID}/custom_hostnames`;
      if (url.pathname === base && req.method === "POST") {
        const hostname = String((body as { hostname?: unknown } | null)?.hostname ?? "");
        const id = `cf-host-${++seq}`;
        const txtName = `_cf-custom-hostname.${hostname}`;
        const txtValue = `cf-dcv-${seq}`;
        const record: CfRecord = {
          id,
          hostname,
          status: "pending",
          verification_status: "pending",
          ownership_verification: { type: "txt", name: txtName, value: txtValue },
          ssl: {
            status: "pending_validation",
            method: "txt",
            type: "dv",
            validation_records: [
              { type: "txt", name: txtName, value: txtValue, status: "pending" },
            ],
          },
        };
        records.set(id, record);
        send(201, { success: true, result: record });
        return;
      }
      const match = new RegExp(`^/zones/${ZONE_ID}/custom_hostnames/([^/]+)$`).exec(url.pathname);
      if (match) {
        const record = records.get(match[1] ?? "");
        if (!record) {
          send(404, { success: false, errors: [{ code: 1000, message: "Not found" }] });
          return;
        }
        if (req.method === "GET") {
          send(200, { success: true, result: record });
          return;
        }
        if (req.method === "DELETE") {
          records.delete(record.id);
          send(200, { success: true, result: { id: record.id } });
          return;
        }
      }
      send(404, { success: false, errors: [{ code: 1000, message: "Not found" }] });
    });
  });
  return listen(server).then((url) => ({
    url,
    requests,
    sslStatus: (id: string, status: string) => {
      const record = records.get(id);
      if (!record) throw new Error(`Custom Hostname desconocido: ${id}`);
      record.ssl.status = status;
      record.status = status === "active" ? "active" : "pending";
      record.verification_status = status === "active" ? "verified" : "pending";
      for (const validation of record.ssl.validation_records) validation.status = status;
    },
    reset: () => {
      records.clear();
      requests.length = 0;
      seq = 0;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  }));
}

/** Stub HTTP local de Google: token, calendarios y eventos con fallo configurable. */
function startGoogleStub() {
  const requests: HttpRequest[] = [];
  const calendars = new Map<string, { summary: string; timeZone: string }>();
  const events = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const state = { failEvents: false };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      requests.push({
        method: req.method ?? "",
        path: url.pathname,
        authorization: req.headers.authorization ?? null,
        body: readBody(raw) ?? (raw ? { raw } : null),
      });
      const reply = (status: number, value?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(value === undefined ? "" : JSON.stringify(value));
      };
      if (url.pathname === "/token") {
        const email = "owner@gmail.com";
        const idToken = [
          "e30",
          Buffer.from(JSON.stringify({ sub: "sub-owner", email })).toString("base64url"),
          "sig",
        ].join(".");
        reply(200, {
          access_token: `at-${++seq}`,
          refresh_token: "rt-owner",
          expires_in: 3600,
          scope: ["openid", "email", CALENDAR_SCOPE].join(" "),
          id_token: idToken,
        });
        return;
      }
      if (url.pathname === "/revoke") {
        reply(200, {});
        return;
      }
      if (!req.headers.authorization?.startsWith("Bearer at-")) {
        reply(401, {});
        return;
      }
      const body = readBody(raw) ?? {};
      if (url.pathname === "/calendar/v3/calendars" && req.method === "POST") {
        const id = `cal-${++seq}@group.calendar.google.com`;
        calendars.set(id, body as { summary: string; timeZone: string });
        reply(200, { id, ...body });
        return;
      }
      const match = /^\/calendar\/v3\/calendars\/([^/]+)\/events/.exec(url.pathname);
      if (match) {
        if (state.failEvents) {
          reply(503, { error: { message: "backend error" } });
          return;
        }
        const id = `evt-${++seq}`;
        const event = { ...body, id, hangoutLink: `https://meet.google.com/abc-${id}` };
        events.set(id, event);
        reply(200, event);
        return;
      }
      reply(404, {});
    });
  });
  return listen(server).then((url) => ({
    url,
    requests,
    calendars,
    events,
    state,
    reset: () => {
      requests.length = 0;
      calendars.clear();
      events.clear();
      seq = 0;
      state.failEvents = false;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  }));
}

type ResendStub = Awaited<ReturnType<typeof startResendStub>>;
type CfStub = Awaited<ReturnType<typeof startCloudflareStub>>;
type GoogleStub = Awaited<ReturnType<typeof startGoogleStub>>;

let resend: ResendStub;
let cf: CfStub;
let google: GoogleStub;
let originalFetch: typeof globalThis.fetch;

/** Ninguna llamada del server puede salir del proceso: todo pasa por stubs HTTP locales. */
beforeAll(async () => {
  resend = await startResendStub();
  cf = await startCloudflareStub();
  google = await startGoogleStub();
  originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (
      !target.startsWith(resend.url) &&
      !target.startsWith(cf.url) &&
      !target.startsWith(google.url)
    ) {
      throw new Error(`Intento de salir al exterior desde el servidor: ${target}`);
    }
    return originalFetch(input, init);
  }) as typeof globalThis.fetch;
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await Promise.all([resend.close(), cf.close(), google.close()]);
});

beforeEach(() => {
  resend.reset();
  cf.reset();
  google.reset();
});

type App = ReturnType<typeof createApp>;
type WaApp = {
  app: App;
  db: Awaited<ReturnType<typeof openEmbeddedPostgres>>["db"];
  auth: ReturnType<typeof createAuth>;
  config: Config;
  client: () => TestClient;
};

async function makeApp(
  options: { resendApiKey?: string | null; googleClient?: boolean; googleFeature?: boolean } = {},
): Promise<WaApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), "nyspero-wa-"));
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL,
    APP_DOMAIN,
    DATA_DIR: dataDir,
    SECRET: TEST_SECRET,
    RESEND_API_URL: resend.url,
    RESEND_API_KEY: options.resendApiKey === undefined ? RESEND_KEY : (options.resendApiKey ?? ""),
    EMAIL_FROM,
    CLOUDFLARE_API_URL: cf.url,
    CLOUDFLARE_API_TOKEN: API_TOKEN,
    CLOUDFLARE_ZONE_ID: ZONE_ID,
    CF_FALLBACK_HOSTNAME: FALLBACK_HOSTNAME,
    GOOGLE_CALENDAR_FEATURE: options.googleFeature ? "on" : "off",
    ...(options.googleClient
      ? {
          GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
          GOOGLE_CLIENT_SECRET: "client-secret",
          GOOGLE_OAUTH_URL: google.url,
          GOOGLE_API_URL: google.url,
          GOOGLE_REDIRECT_URL: `${APP_URL}/api/integrations/google/callback`,
        }
      : {}),
  });
  config.webDistDir = "/nonexistent";
  config.bookingGuard = TEST_GUARD_SETTINGS;
  const { db } = await openEmbeddedPostgres();
  const auth = createAuth({ db, config });
  const app = createApp({ db, auth, config, push: null, meter: null });
  return { app, db, auth, config, client: () => clientFor(app) };
}

/** Cliente con Host y Origin explícitos y cookie jar, sin simular aislamiento alguno. */
function clientFor(app: App, host = "localhost:3000"): TestClient {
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
    const res = await app.request(`${APP_URL}${requestPath}`, {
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

  const raw = async (method: string, requestPath: string, payload?: Uint8Array, type?: string) => {
    const headers = new Headers({ host, origin });
    if (type) headers.set("content-type", type);
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    return app.request(`${APP_URL}${requestPath}`, { method, headers, body: payload });
  };

  return {
    raw,
    get: (requestPath, extraHeaders) => request("GET", requestPath, undefined, extraHeaders),
    post: (requestPath, body = {}, extraHeaders) =>
      request("POST", requestPath, body, extraHeaders),
    patch: (requestPath, body) => request("PATCH", requestPath, body),
    put: (requestPath, body) => request("PUT", requestPath, body),
    delete: (requestPath) => request("DELETE", requestPath),
  };
}

const headersFor = (host: string) => ({ host, origin: `https://${host}` });

function nextSaturday(): string {
  let date = addDays(todayIn(TZ), 2);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
}

async function shop(app: WaApp) {
  const owner = await setUpOwner(app);
  const business = await createBusiness(owner, {
    name: "Barbería Sur",
    slug: "barberia-sur",
    timezone: TZ,
    currency: "ARS",
    locale: "es",
    phone: "+54 11 5555 1234",
    email: "hola@barberiasur.com.ar",
  });
  const base = `/api/businesses/${business.id}`;
  expect((await owner.patch(base, { phone: "+54 11 5555 1234" })).status).toBe(200);
  app.auth.invalidateTrustedOrigins();
  const service = (
    await owner.post(`${base}/services`, {
      name: "Corte",
      durationMin: 30,
      priceAmount: 15_000,
    })
  ).body.service as { id: string; name: string };
  let localNumber = 30_000_000;
  const book = async (time = "10:00", firstName = "Ana") => {
    const visitor = app.client();
    const proof = await solveProof(visitor, business.slug);
    return visitor.post(`/api/public/businesses/${business.slug}/bookings`, {
      serviceId: service.id,
      resourceId: null,
      date: nextSaturday(),
      time,
      proof,
      customer: {
        firstName,
        lastName: "Pérez",
        phone: `+54 9 11 ${localNumber++}`,
        email: `ana${localNumber}@example.com`,
      },
    });
  };
  return { owner, business, base, service, book };
}

/** Crea y activa un dominio propio contra el stub de Cloudflare, sin fingir estados. */
async function activateDomain(app: WaApp, owner: TestClient, base: string, hostname: string) {
  const created = await owner.post(`${base}/domains`, { hostname });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const domain = created.body.domain as { id: string; cfHostnameId: string };
  const [row] = await app.db.select().from(domains).where(eq(domains.id, domain.id));
  expect(row?.cfHostnameId).toBeTruthy();
  cf.sslStatus(row?.cfHostnameId ?? "", "active");
  const verified = await owner.post(`${base}/domains/${domain.id}/verify`);
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  expect(verified.body.domain.estado).toBe("activo");
  app.auth.invalidateTrustedOrigins();
  return hostname;
}

/** Conecta la cuenta de Google del owner siguiendo el consentimiento real. */
async function connectGoogle(client: TestClient) {
  const start = await client.raw("GET", "/api/integrations/google/start?returnTo=/admin/account");
  expect(start.status).toBe(302);
  const consent = new URL(start.headers.get("location") ?? "");
  expect(consent.origin).toBe("https://accounts.google.com");
  const state = consent.searchParams.get("state") ?? "";
  const back = await client.raw(
    "GET",
    `/api/integrations/google/callback?code=code-owner&state=${encodeURIComponent(state)}`,
  );
  expect(back.status).toBe(302);
}

const textOf = (url: string) => decodeURIComponent(new URL(url).searchParams.get("text") ?? "");

describe("links wa.me con el host activo del tenant", () => {
  it("usa el subdominio del comercio y sus datos reales en la vista previa", async () => {
    const app = await makeApp();
    const { owner, business, base, service } = await shop(app);
    const host = `${business.slug}.${APP_DOMAIN}`;
    const preview = await owner.get(
      `${base}/notifications/preview?serviceId=${service.id}&date=${nextSaturday()}&time=10:00`,
      headersFor(host),
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body).toMatchObject({ emailConfigured: true, googleEnabled: false });
    const url = new URL(preview.body.waMeUrl as string);
    expect(url.protocol).toBe("https:");
    expect(url.host).toBe("wa.me");
    expect(url.pathname).toMatch(/^\/\d{8,15}$/);
    const text = textOf(url.toString());
    expect(text).toContain(business.name);
    expect(text).toContain(`https://${host}`);
    expect(text).not.toContain(`https://${FALLBACK_HOSTNAME}`);
  });

  it("usa el dominio propio activo y no el subdominio por defecto", async () => {
    const app = await makeApp();
    const { owner, business, base } = await shop(app);
    const hostname = await activateDomain(app, owner, base, `turnos.${business.slug}.com.ar`);
    const preview = await owner.get(`${base}/notifications/preview`, headersFor(hostname));
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const text = textOf(preview.body.waMeUrl as string);
    expect(text).toContain(`https://${hostname}`);
    expect(text).not.toContain(`${business.slug}.${APP_DOMAIN}`);
  });
});

describe("dedupe de entregas wa_me", () => {
  it("registra cada link una sola vez con canal wa_me y el host activo", async () => {
    const app = await makeApp();
    const { owner, business, base, service } = await shop(app);
    await activateDomain(app, owner, base, `turnos.${business.slug}.com.ar`);
    const flow = (
      await owner.post(`${base}/automations`, {
        name: "Recordatorio por WhatsApp",
        trigger: "before",
        offsetMin: 60,
        actions: [
          {
            id: "wa",
            type: "whatsapp",
            template: "recordatorio_cita",
            language: "es",
            variables: [],
          },
        ],
      })
    ).body.automation as { id: string };
    expect(flow).toBeTruthy();

    // Un turno debido para el recordatorio, creado antes de la ventana.
    const now = Date.now();
    const [customer] = await app.db
      .insert(customers)
      .values({
        businessId: business.id,
        shortId: "cli-test-1",
        firstName: "Ana",
        lastName: "Pérez",
        phone: "+5491130000001",
        email: "ana@example.com",
      })
      .returning();
    // Recordatorio 60 min antes: el turno cae en la ventana de gracia (45–60 min).
    const startsAt = new Date(now + 50 * 60_000);
    const [appointment] = await app.db
      .insert(appointments)
      .values({
        code: await newBookingCode(app.db),
        businessId: business.id,
        customerId: (customer as Customer).id,
        serviceId: service.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        serviceName: service.name,
        status: "confirmed",
        createdAt: new Date(now - 2 * 60 * 60_000),
      })
      .returning();

    // Dos barridos del mismo momento no deben duplicar la entrega.
    await app.app.automations.sweep(now);
    await app.app.automations.sweep(now);
    await app.app.automations.deliverDue();

    const rows = await app.db
      .select()
      .from(automationDeliveries)
      .where(eq(automationDeliveries.channel, "wa_me"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      appointmentId: appointment?.id,
      status: "sent",
      attempts: 1,
    });
    expect(rows[0]?.dedupeKey).toBeTruthy();
    const payload = rows[0]?.payload ?? {};
    expect(String(payload.waMeUrl ?? "")).toMatch(/^https:\/\/wa\.me\//);
    expect(JSON.stringify(payload)).toContain(`turnos.${business.slug}.com.ar`);
    // Sin llamadas a Cloud API: el link wa.me no sale al exterior.
    expect(resend.requests).toHaveLength(0);
    expect(google.requests).toHaveLength(0);
  });
});

describe("email con Resend y sin credenciales", () => {
  it("envía el correo de prueba por el stub HTTP local de Resend con Bearer y EMAIL_FROM", async () => {
    const app = await makeApp();
    const { owner, base } = await shop(app);
    expect((await owner.get(`${base}/notifications/preview`)).body.emailConfigured).toBe(true);

    const sent = await owner.post(`${base}/notifications/preview`, {
      to: "prueba@example.com",
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(resend.requests).toHaveLength(1);
    const request = resend.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.path).toBe("/emails");
    expect(request?.authorization).toBe(`Bearer ${RESEND_KEY}`);
    expect(String(request?.body?.from ?? "")).toContain(EMAIL_FROM);
    expect(request?.body?.to).toEqual(["prueba@example.com"]);
    expect(request?.body?.subject).toBeTruthy();
    expect(request?.body?.text).toBeTruthy();
  });

  it("sin RESEND_API_KEY ni SMTP devuelve 503 email_not_configured y no deja ningún cambio", async () => {
    const app = await makeApp({ resendApiKey: null });
    const { owner, base } = await shop(app);
    expect((await owner.get(`${base}/notifications/preview`)).body.emailConfigured).toBe(false);
    const before = await app.db.select().from(automationDeliveries);

    const attempt = await owner.post(`${base}/notifications/preview`, {
      to: "prueba@example.com",
    });
    expect(attempt.status).toBe(503);
    expect(attempt.body.error?.code).toBe("email_not_configured");
    expect(resend.requests).toHaveLength(0);
    expect(await app.db.select().from(automationDeliveries)).toEqual(before);
  });
});

describe("Google Calendar no bloquea la reserva", () => {
  it("con el flag desactivado la reserva entra sin tocar Google", async () => {
    const app = await makeApp({ googleFeature: false });
    const { owner, base, book } = await shop(app);
    expect((await owner.get(`${base}/notifications/preview`)).body.googleEnabled).toBe(false);

    const booking = await book();
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    expect(booking.body.appointment.status).toBe("confirmed");
    expect(google.requests).toHaveLength(0);
  });

  it("un fallo de Google al crear el evento nunca impide confirmar el turno", async () => {
    const app = await makeApp({ googleClient: true, googleFeature: true });
    const { owner, book } = await shop(app);
    await connectGoogle(owner);
    google.state.failEvents = true;

    const booking = await book("11:00");
    expect(booking.status, JSON.stringify(booking.body)).toBe(201);
    expect(booking.body.appointment.status).toBe("confirmed");
    expect(google.requests.some((r) => r.path.includes("/events"))).toBe(true);
    expect(google.events.size).toBe(0);
  });
});
