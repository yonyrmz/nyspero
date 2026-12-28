import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { addDays, parseTime, todayIn, zonedTimeToInstant } from "@nyspero/core";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { loadConfig } from "../src/config.ts";
import { type Db, openEmbeddedPostgres } from "../src/db/client.ts";
import { appointments, type Customer, customers } from "../src/db/schema.ts";
import { newBookingCode } from "../src/lib/codes.ts";
import { businessInput, OWNER, TEST_GUARD_SETTINGS } from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TZ = "America/Argentina/Buenos_Aires";
const TEST_SECRET = "test-secret-that-is-long-enough-for-better-auth";
const RESEND_KEY = "re_test_local_stub";
const EMAIL_FROM = "nyspero@send.nyspero.com.ar";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };
// biome-ignore lint/suspicious/noExplicitAny: Resend payloads are checked ad hoc.
type JsonRow = Record<string, any>;
type DbRows = Record<string, unknown>[];

const resend = {
  calls: [] as { url: string; authorization: string | null; body: JsonRow }[],
  fail: false,
};

/**
 * Ningún mensaje sale del proceso: el único fetch permitido es el endpoint de Resend, que
 * responde como el stub local. Cualquier otra URL falla de inmediato.
 */
function mockResend() {
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== "https://api.resend.com/emails") {
      return Promise.reject(new Error(`Intento de salir al exterior desde el servidor: ${url}`));
    }
    const headers = new Headers(init?.headers);
    let body: JsonRow = {};
    try {
      body = JSON.parse(String(init?.body ?? "{}")) as JsonRow;
    } catch {
      body = {};
    }
    resend.calls.push({ url, authorization: headers.get("authorization"), body });
    if (resend.fail) {
      return Promise.resolve(
        new Response(JSON.stringify({ message: "temporary failure" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ id: `resend-${resend.calls.length}` }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
  });
}

beforeEach(() => {
  resend.calls.length = 0;
  resend.fail = false;
  mockResend();
});

afterEach(() => vi.unstubAllGlobals());

/** PGlite devuelve filas directas; node-postgres las envuelve en { rows }. */
async function execSql(db: Db, statement: ReturnType<typeof sql>): Promise<DbRows> {
  const result = (await db.execute(statement)) as unknown;
  return Array.isArray(result) ? (result as DbRows) : ((result as { rows?: DbRows }).rows ?? []);
}

/** Cliente con Host, Origin y cookie jar propios, igual que saas.test.ts. */
function clientOf(app: ReturnType<typeof createApp>, host = "localhost:3000") {
  const cookies = new Map<string, string>();
  const origin = host === "localhost:3000" ? APP_URL : `https://${host}`;

  const request = async (
    method: string,
    endpoint: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<JsonResponse> => {
    const headers = new Headers({ host, origin, ...extra });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const res = await app.request(`${APP_URL}${endpoint}`, {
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
    cookies,
    raw: (method: string, endpoint: string, payload?: Uint8Array, type?: string) => {
      const headers = new Headers({ host, origin });
      if (type) headers.set("content-type", type);
      if (cookies.size > 0) {
        headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
      }
      return app.request(`${APP_URL}${endpoint}`, { method, headers, body: payload });
    },
    get: (endpoint: string, extra?: Record<string, string>) =>
      request("GET", endpoint, undefined, extra),
    post: (endpoint: string, body: unknown = {}, extra?: Record<string, string>) =>
      request("POST", endpoint, body, extra),
    patch: (endpoint: string, body: unknown) => request("PATCH", endpoint, body),
    delete: (endpoint: string) => request("DELETE", endpoint),
  };
}

async function makeApp() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "nyspero-mensajes-"));
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL,
    APP_DOMAIN,
    DATA_DIR: dataDir,
    SECRET: TEST_SECRET,
    RESEND_API_KEY: RESEND_KEY,
    EMAIL_FROM,
  });
  config.webDistDir = "/nonexistent";
  config.bookingGuard = TEST_GUARD_SETTINGS;
  const { db } = await openEmbeddedPostgres();
  const auth = createAuth({ db, config });
  const app = createApp({ db, auth, config, push: null, meter: null });
  const owner = clientOf(app);
  const setup = await owner.post("/api/setup", OWNER);
  expect(setup.status, `setup: ${JSON.stringify(setup.body)}`).toBe(200);
  const created = await owner.post(
    "/api/businesses",
    businessInput({
      name: "Depilación LUNA",
      slug: "depilacion-luna",
      timezone: TZ,
      currency: "ARS",
      locale: "es",
    }),
  );
  expect(created.status, `alta de comercio: ${JSON.stringify(created.body)}`).toBe(201);
  const business = created.body.business as { id: string; slug: string; name: string };
  const base = `/api/businesses/${business.id}`;
  expect((await owner.patch(base, { phone: "+54 11 5555 1234" })).status).toBe(200);
  return { app, db, owner, business, base };
}

const TODAY = todayIn(TZ);
const IN_FROM = addDays(TODAY, 3);
const IN_TO = addDays(TODAY, 10);
const OUT_DATE = addDays(TODAY, 20);

const NAMES: Record<string, string> = {
  ana: "Ana",
  beto: "Beto",
  caro: "Caro",
  dani: "Dani",
  ema: "Ema",
  fran: "Fran",
  gabi: "Gabi",
};

async function addCustomer(
  db: Db,
  businessId: string,
  key: string,
  options: { email?: string | null; phone?: string | null; optOut?: boolean } = {},
) {
  const [row] = await db
    .insert(customers)
    .values({
      businessId,
      shortId: `cli-${key}`,
      firstName: NAMES[key] ?? key,
      lastName: "Pérez",
      email: options.email === undefined ? `${key}@example.com` : options.email,
      phone:
        options.phone === undefined
          ? `+549113000${String(Object.keys(NAMES).indexOf(key) + 1).padStart(3, "0")}`
          : options.phone,
    })
    .returning();
  if (!row) throw new Error(`no se pudo crear el cliente ${key}`);
  if (options.optOut) {
    await execSql(db, sql`update customers set opt_out_messages = true where id = ${row.id}`);
  }
  return row as Customer;
}

async function addAppointment(
  db: Db,
  businessId: string,
  customerId: string,
  serviceId: string,
  serviceName: string,
  date: string,
  time: string,
  status: "confirmed" | "cancelled" = "confirmed",
) {
  const startsAt = new Date(zonedTimeToInstant(date, parseTime(time), TZ));
  const [row] = await db
    .insert(appointments)
    .values({
      code: await newBookingCode(db),
      businessId,
      customerId,
      serviceId,
      serviceName,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60_000),
      status,
    })
    .returning();
  if (!row) throw new Error("no se pudo crear el turno");
  return row;
}

/** Comercio de depilación con clientes y turnos repartidos por servicio, fecha y estado. */
async function depilationShop() {
  const ctx = await makeApp();
  const { owner, db, base, business } = ctx;

  const laser = (
    await owner.post(`${base}/services`, {
      name: "Depilación láser",
      durationMin: 60,
      priceAmount: 45_000,
    })
  ).body.service as { id: string; name: string };
  const manicura = (
    await owner.post(`${base}/services`, {
      name: "Manicura",
      durationMin: 45,
      priceAmount: 18_000,
    })
  ).body.service as { id: string; name: string };

  const ana = await addCustomer(db, business.id, "ana");
  const beto = await addCustomer(db, business.id, "beto", { email: null });
  const caro = await addCustomer(db, business.id, "caro");
  const dani = await addCustomer(db, business.id, "dani");
  const ema = await addCustomer(db, business.id, "ema");
  const fran = await addCustomer(db, business.id, "fran", { optOut: true });
  const gabi = await addCustomer(db, business.id, "gabi");

  // Ana tiene dos turnos del mismo servicio: la segmentación debe deduplicarla y usar el último.
  const anaFirst = await addAppointment(
    db,
    business.id,
    ana.id,
    laser.id,
    laser.name,
    IN_FROM,
    "10:00",
  );
  const anaLast = await addAppointment(
    db,
    business.id,
    ana.id,
    laser.id,
    laser.name,
    IN_TO,
    "11:00",
  );
  const betoAppt = await addAppointment(
    db,
    business.id,
    beto.id,
    laser.id,
    laser.name,
    addDays(TODAY, 5),
    "15:00",
  );
  const caroAppt = await addAppointment(
    db,
    business.id,
    caro.id,
    manicura.id,
    manicura.name,
    addDays(TODAY, 4),
    "10:00",
  );
  const daniAppt = await addAppointment(
    db,
    business.id,
    dani.id,
    laser.id,
    laser.name,
    addDays(TODAY, 6),
    "12:00",
    "cancelled",
  );
  const emaAppt = await addAppointment(
    db,
    business.id,
    ema.id,
    laser.id,
    laser.name,
    OUT_DATE,
    "10:00",
  );
  const franAppt = await addAppointment(
    db,
    business.id,
    fran.id,
    laser.id,
    laser.name,
    addDays(TODAY, 7),
    "10:00",
  );
  const gabiAppt = await addAppointment(
    db,
    business.id,
    gabi.id,
    laser.id,
    laser.name,
    addDays(TODAY, 4),
    "12:00",
  );

  return {
    ...ctx,
    laser,
    manicura,
    people: { ana, beto, caro, dani, ema, fran, gabi },
    codes: {
      anaFirst: anaFirst.code,
      anaLast: anaLast.code,
      beto: betoAppt.code,
      caro: caroAppt.code,
      dani: daniAppt.code,
      ema: emaAppt.code,
      fran: franAppt.code,
      gabi: gabiAppt.code,
    },
  };
}

/** Acepta las variantes de nombres en inglés/español que el contrato permite para el segmento. */
function segmentOf(options: {
  serviceId?: string;
  from?: string;
  to?: string;
  status?: string;
}): JsonRow {
  return {
    ...(options.serviceId ? { serviceId: options.serviceId } : {}),
    ...(options.from ? { from: options.from, dateFrom: options.from, fromDate: options.from } : {}),
    ...(options.to ? { to: options.to, dateTo: options.to, toDate: options.to } : {}),
    ...(options.status ? { status: options.status, estado: options.status } : {}),
  };
}

/** Busca una colección de destinatarios o entregas en la forma de respuesta que elija A1. */
function findRows(value: unknown, names: string[]): JsonRow[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is JsonRow => Boolean(item) && typeof item === "object");
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as JsonRow)) {
      if (names.includes(key) && Array.isArray(child)) {
        return child.filter((item): item is JsonRow => Boolean(item) && typeof item === "object");
      }
    }
    for (const child of Object.values(value as JsonRow)) {
      const found = findRows(child, names);
      if (found.length > 0) return found;
    }
  }
  return [];
}

function findId(value: unknown, names: string[] = ["campaignId", "id"]): string | null {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as JsonRow)) {
      if (names.includes(key) && (typeof child === "string" || typeof child === "number")) {
        return String(child);
      }
    }
    for (const child of Object.values(value as JsonRow)) {
      const found = findId(child, names);
      if (found) return found;
    }
  }
  return null;
}

const previewRecipients = (body: unknown) =>
  findRows(body, ["recipients", "destinatarios", "customers", "clientes", "items"]);

const deliveriesOf = async (db: Db, campaignId: string): Promise<DbRows> =>
  execSql(db, sql`select * from message_deliveries where campaign_id = ${campaignId}`);

const campaignOf = async (db: Db, campaignId: string): Promise<DbRows> =>
  execSql(db, sql`select * from message_campaigns where id = ${campaignId}`);

const textOf = (url: unknown) => {
  expect(typeof url).toBe("string");
  return decodeURIComponent(new URL(String(url)).searchParams.get("text") ?? "");
};

/** Dispara el sweeper de campañas por la ruta admin, sin esperar al timer del loop. */
async function deliverDue(owner: ReturnType<typeof clientOf>, base: string) {
  for (let tick = 0; tick < 5; tick++) {
    const res = await owner.post(`${base}/messages/deliver-due`, {});
    expect(res.status, `sweeper: ${JSON.stringify(res.body)}`).toBe(200);
    if (!res.body.sent) break;
  }
}

const MESSAGE =
  "Hola {{nombre}} {{apellido}}, tu turno de {{servicio}} es el {{fecha}} a las {{hora}} " +
  "(código {{codigo}}) en {{negocio}}. Si no querés recibir mensajes, respondé BAJA.";

describe("F8 mensajes a clientes: segmentación, variables, canales, dedupe y baja", () => {
  it("preview segmenta por servicio, rango de fechas y estado, y excluye opt_out_messages", async () => {
    const shop = await depilationShop();
    const segment = segmentOf({
      serviceId: shop.laser.id,
      from: IN_FROM,
      to: IN_TO,
      status: "confirmed",
    });

    const res = await shop.owner.post(`${shop.base}/messages/preview`, { segment });
    expect(res.status, `preview: ${JSON.stringify(res.body)}`).toBe(200);
    const rows = previewRecipients(res.body);
    expect(rows, `destinatarios: ${JSON.stringify(res.body)}`).toHaveLength(3);

    const preview = JSON.stringify(rows);
    expect(preview).toContain("ana@example.com");
    expect(preview).toContain("Beto");
    expect(preview).toContain("gabi@example.com");
    // Dedupe: Ana tiene dos turnos y aparece una sola vez, con el código del último.
    expect(preview).toContain(shop.codes.anaLast);
    expect(preview).not.toContain(shop.codes.anaFirst);
    // Fuera del segmento: otra especialidad, cancelado, fecha posterior y dado de baja.
    expect(preview).not.toContain("caro@example.com");
    expect(preview).not.toContain("dani@example.com");
    expect(preview).not.toContain("ema@example.com");
    expect(preview).not.toContain("fran@example.com");

    const manicura = await shop.owner.post(`${shop.base}/messages/preview`, {
      segment: segmentOf({ serviceId: shop.manicura.id }),
    });
    expect(manicura.status).toBe(200);
    expect(JSON.stringify(previewRecipients(manicura.body))).toContain("caro@example.com");
    expect(previewRecipients(manicura.body)).toHaveLength(1);

    const cancelled = await shop.owner.post(`${shop.base}/messages/preview`, {
      segment: segmentOf({ serviceId: shop.laser.id, status: "cancelled" }),
    });
    expect(cancelled.status).toBe(200);
    expect(JSON.stringify(previewRecipients(cancelled.body))).toContain("dani@example.com");

    const later = await shop.owner.post(`${shop.base}/messages/preview`, {
      segment: segmentOf({ serviceId: shop.laser.id, from: OUT_DATE, to: OUT_DATE }),
    });
    expect(later.status).toBe(200);
    expect(JSON.stringify(previewRecipients(later.body))).toContain("ema@example.com");
    expect(JSON.stringify(previewRecipients(later.body))).not.toContain("ana@example.com");
  });

  it("rechaza un segmento vacío", async () => {
    const shop = await depilationShop();
    const res = await shop.owner.post(`${shop.base}/messages`, {
      name: "Sin segmento",
      channel: "email",
      segment: {},
      message: MESSAGE,
    });
    expect([400, 422], JSON.stringify(res.body)).toContain(res.status);
  });

  it("renderiza variables, deduplica entregas y envía email por Resend mockeado", async () => {
    const shop = await depilationShop();
    const segment = segmentOf({
      serviceId: shop.laser.id,
      from: IN_FROM,
      to: IN_TO,
      status: "confirmed",
    });

    const created = await shop.owner.post(`${shop.base}/messages`, {
      name: "Recordatorio depilación",
      channel: "email",
      segment,
      message: MESSAGE,
    });
    expect(created.status, `crear campaña: ${JSON.stringify(created.body)}`).toBe(201);
    const campaignId = findId(created.body, ["campaignId", "id"]);
    expect(campaignId, JSON.stringify(created.body)).toBeTruthy();
    if (!campaignId) return;

    const [campaign] = await campaignOf(shop.db, campaignId);
    expect(campaign).toMatchObject({ channel: "email" });
    expect(["scheduled", "sending", "sent"]).toContain(campaign?.status);

    const before = await deliveriesOf(shop.db, campaignId);
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(before.every((row) => row.status === "pending")).toBe(true);
    expect(new Set(before.map((row) => row.customer_id)).size).toBe(before.length);
    for (const row of before) {
      expect(String(row.dedupe_key)).toBe(`msg:${campaignId}:${String(row.customer_id)}`);
      expect(String(row.rendered_text)).not.toContain("{{");
      expect(String(row.rendered_text)).toContain("BAJA");
      expect(String(row.rendered_text)).toContain("Depilación LUNA");
    }
    const anaDelivery = before.find((row) => row.customer_id === shop.people.ana.id);
    expect(String(anaDelivery?.rendered_text)).toContain("Ana Pérez");
    expect(String(anaDelivery?.rendered_text)).toContain("Depilación láser");
    expect(String(anaDelivery?.rendered_text)).toContain(shop.codes.anaLast);
    expect(String(anaDelivery?.rendered_text)).not.toContain(shop.codes.anaFirst);
    expect(resend.calls).toHaveLength(0);

    await deliverDue(shop.owner, shop.base);
    expect(resend.calls).toHaveLength(2);
    expect(resend.calls.every((call) => call.authorization === `Bearer ${RESEND_KEY}`)).toBe(true);
    expect(resend.calls.map((call) => JSON.stringify(call.body.to)).sort()).toEqual([
      JSON.stringify(["ana@example.com"]),
      JSON.stringify(["gabi@example.com"]),
    ]);
    const anaMail = resend.calls.find((call) =>
      JSON.stringify(call.body.to).includes("ana@example.com"),
    );
    expect(String(anaMail?.body.text)).toContain("Ana Pérez");
    expect(String(anaMail?.body.text)).toContain(shop.codes.anaLast);
    expect(String(anaMail?.body.text)).toContain("BAJA");

    // Un segundo barrido no reenvía nada: cada dedupe_key se procesa una sola vez.
    await deliverDue(shop.owner, shop.base);
    expect(resend.calls).toHaveLength(2);

    const history = await shop.owner.get(`${shop.base}/messages/${campaignId}/deliveries`);
    expect(history.status, `historial: ${JSON.stringify(history.body)}`).toBe(200);
    expect(findRows(history.body, ["deliveries", "items"]).length).toBeGreaterThanOrEqual(2);
  });

  it("genera wa_me_url sin envío automático", async () => {
    const shop = await depilationShop();
    const created = await shop.owner.post(`${shop.base}/messages`, {
      name: "Difusión WhatsApp",
      channel: "wa_me",
      segment: segmentOf({ serviceId: shop.laser.id, from: IN_FROM, to: IN_TO }),
      message: MESSAGE,
    });
    expect(created.status, `crear campaña wa_me: ${JSON.stringify(created.body)}`).toBe(201);
    const campaignId = findId(created.body, ["campaignId", "id"]);
    expect(campaignId).toBeTruthy();
    if (!campaignId) return;

    const rows = await deliveriesOf(shop.db, campaignId);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const row of rows) {
      expect(row.status).toBe("ready");
      expect(row.sent_at).toBeNull();
      const url = new URL(String(row.wa_me_url));
      expect(url.host).toBe("wa.me");
      expect(url.pathname).toMatch(/^\/\d{8,15}$/);
      const text = textOf(url.toString());
      expect(text).not.toContain("{{");
      expect(text).toContain("BAJA");
      expect(text).toContain("Depilación LUNA");
    }
    const anaRow = rows.find((row) => row.customer_id === shop.people.ana.id);
    expect(textOf(String(anaRow?.wa_me_url))).toContain("Ana Pérez");
    expect(textOf(String(anaRow?.wa_me_url))).toContain(shop.codes.anaLast);

    // wa.me nunca dispara envío automático ni por Resend ni en el sweeper.
    expect(resend.calls).toHaveLength(0);
    await deliverDue(shop.owner, shop.base);
    expect(resend.calls).toHaveLength(0);
    expect((await deliveriesOf(shop.db, campaignId)).every((row) => row.status === "ready")).toBe(
      true,
    );
  });

  it("programa, cancela y no envía entregas pendientes tras la cancelación", async () => {
    const shop = await depilationShop();
    const created = await shop.owner.post(`${shop.base}/messages`, {
      name: "Campaña programada",
      channel: "email",
      segment: segmentOf({ serviceId: shop.laser.id, from: IN_FROM, to: IN_TO }),
      message: MESSAGE,
      scheduledAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
    });
    expect(created.status, `crear campaña: ${JSON.stringify(created.body)}`).toBe(201);
    const campaignId = findId(created.body, ["campaignId", "id"]);
    expect(campaignId).toBeTruthy();
    if (!campaignId) return;

    const cancelled = await shop.owner.post(`${shop.base}/messages/${campaignId}/cancel`, {});
    expect(cancelled.status, `cancelar: ${JSON.stringify(cancelled.body)}`).toBe(200);
    expect((await campaignOf(shop.db, campaignId))[0]?.status).toBe("cancelled");

    await deliverDue(shop.owner, shop.base);
    expect(resend.calls).toHaveLength(0);
    const rows = await deliveriesOf(shop.db, campaignId);
    expect(rows.every((row) => !["ready", "sent"].includes(String(row.status)))).toBe(true);
  });

  it("da de baja y reactiva a un cliente desde opt-out", async () => {
    const shop = await depilationShop();
    const segment = segmentOf({
      serviceId: shop.laser.id,
      from: IN_FROM,
      to: IN_TO,
      status: "confirmed",
    });

    const off = await shop.owner.post(`${shop.base}/messages/opt-out`, {
      customerId: shop.people.ana.id,
      optOut: true,
    });
    expect(off.status, `opt-out: ${JSON.stringify(off.body)}`).toBe(200);
    const [anaRow] = await execSql(
      shop.db,
      sql`select opt_out_messages from customers where id = ${shop.people.ana.id}`,
    );
    expect(anaRow?.opt_out_messages).toBe(true);

    const previewOff = await shop.owner.post(`${shop.base}/messages/preview`, { segment });
    expect(previewOff.status).toBe(200);
    expect(JSON.stringify(previewOff.body)).not.toContain("ana@example.com");

    const on = await shop.owner.post(`${shop.base}/messages/opt-out`, {
      customerId: shop.people.ana.id,
      optOut: false,
    });
    expect(on.status, `reactivar: ${JSON.stringify(on.body)}`).toBe(200);
    const previewOn = await shop.owner.post(`${shop.base}/messages/preview`, { segment });
    expect(JSON.stringify(previewOn.body)).toContain("ana@example.com");
  });

  it("solo permite campañas a administradores del comercio", async () => {
    const shop = await depilationShop();
    expect((await shop.owner.get(`${shop.base}/messages`)).status).toBe(200);

    const invite = await shop.owner.post(`${shop.base}/access`, {
      email: "profesional@example.com",
    });
    expect(invite.status, JSON.stringify(invite.body)).toBe(201);
    const token = String(invite.body.inviteUrl).split("/invite/")[1] ?? "";
    const professional = clientOf(shop.app);
    const accepted = await professional.post(`/api/invitations/${token}/accept`, {
      name: "Pro",
      password: "client-password",
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    await execSql(
      shop.db,
      sql`update business_members set role = 'professional' where business_id = ${shop.business.id} and user_id = (select id from users where email = ${"profesional@example.com"})`,
    );

    expect((await professional.get(`${shop.base}/messages`)).status).toBe(403);
    expect(
      (
        await professional.post(`${shop.base}/messages/preview`, {
          segment: segmentOf({ serviceId: shop.laser.id }),
        })
      ).status,
    ).toBe(403);
  });
});
