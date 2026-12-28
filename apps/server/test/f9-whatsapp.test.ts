import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  addDays,
  bookingDetailsSchema,
  bookingFormSchema,
  DEFAULT_BOOKING_FORM,
  parseTime,
  todayIn,
  weekdayOf,
  zonedTimeToInstant,
} from "@nyspero/core";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import type { Db } from "../src/db/client.ts";
import { appointments, type Customer, customers, MESSAGE_CHANNELS } from "../src/db/schema.ts";
import { newBookingCode } from "../src/lib/codes.ts";
import { encryptSecret } from "../src/lib/secrets.ts";
import { createWhatsapp } from "../src/lib/whatsapp.ts";
import { createBusiness, createTestApp, setUpOwner, type TestClient } from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TZ = "America/Argentina/Buenos_Aires";
const TEST_SECRET = "test-secret-that-is-long-enough-for-better-auth";
const GRAPH_BASE = "https://graph.facebook.com/v25.0";

// biome-ignore lint/suspicious/noExplicitAny: Graph payloads are checked ad hoc.
type JsonRow = Record<string, any>;
type DbRows = Record<string, unknown>[];

type GraphCall = {
  url: string;
  method: string;
  authorization: string | null;
  body: JsonRow;
};

const graph = {
  calls: [] as GraphCall[],
  messageSeq: 0,
};

/**
 * Ningún mensaje sale del proceso: el único fetch permitido apunta a la Graph API de Meta y
 * responde con un stub local. Cualquier otra URL falla de inmediato.
 */
function mockGraph() {
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(`${GRAPH_BASE}/`)) {
      return Promise.reject(new Error(`Intento de salir al exterior desde el servidor: ${url}`));
    }
    let body: JsonRow = {};
    try {
      body = JSON.parse(String(init?.body ?? "{}")) as JsonRow;
    } catch {
      body = {};
    }
    const method = init?.method ?? "GET";
    graph.calls.push({
      url,
      method,
      authorization: new Headers(init?.headers).get("authorization"),
      body,
    });
    const path = url.slice(GRAPH_BASE.length + 1);
    const answer: unknown =
      method === "POST" && path.endsWith("/messages")
        ? { messages: [{ id: `wamid.f9-${++graph.messageSeq}` }] }
        : path.includes("message_templates")
          ? { data: [] }
          : { display_phone_number: "+54 11 5555-0000", verified_name: "Comercio F9" };
    return Promise.resolve(
      new Response(JSON.stringify(answer), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  });
}

beforeEach(() => {
  graph.calls.length = 0;
  graph.messageSeq = 0;
  mockGraph();
});

afterEach(() => vi.unstubAllGlobals());

/** PGlite devuelve filas directas; node-postgres las envuelve en { rows }. */
async function execSql(db: Db, statement: ReturnType<typeof sql>): Promise<DbRows> {
  const result = (await db.execute(statement)) as unknown;
  return Array.isArray(result) ? (result as DbRows) : ((result as { rows?: DbRows }).rows ?? []);
}

const messageCalls = () =>
  graph.calls.filter((call) => call.method === "POST" && call.url.endsWith("/messages"));

const bodyParameters = (call: GraphCall): JsonRow[] => {
  const components = call.body.template?.components;
  if (!Array.isArray(components)) return [];
  const body = components.find((item: JsonRow) => item?.type === "body");
  return Array.isArray(body?.parameters) ? (body.parameters as JsonRow[]) : [];
};

const paramsByName = (call: GraphCall): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const param of bodyParameters(call)) {
    if (typeof param.parameter_name === "string" && typeof param.text === "string") {
      out[param.parameter_name] = param.text;
    }
  }
  return out;
};

const digits = (phone: unknown) => String(phone ?? "").replace(/\D/g, "");

async function makeApp() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "nyspero-f9-"));
  const app = await createTestApp({ whatsappApiUrl: GRAPH_BASE });
  const owner = await setUpOwner(app);
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL,
    APP_DOMAIN,
    DATA_DIR: dataDir,
    SECRET: TEST_SECRET,
    WHATSAPP_API_URL: GRAPH_BASE,
  });
  return { app, owner, config };
}

/** Inserta una conexión por negocio (o legacy con business_id null) sin depender del ORM. */
async function insertConnection(
  db: Db,
  options: { businessId: string | null; phoneNumberId: string; wabaId: string; token: string },
) {
  const [row] = await execSql(
    db,
    sql`insert into whatsapp_connections
          (id, business_id, phone_number_id, waba_id, encrypted_access_token,
           webhook_verify_token, status, created_at, updated_at)
        values (${randomUUID()}, ${options.businessId}, ${options.phoneNumberId},
                ${options.wabaId}, ${encryptSecret(TEST_SECRET, options.token)},
                ${randomUUID()}, 'connected', now(), now())
        returning id`,
  );
  return String(row?.id ?? "");
}

/** Firma contra el contrato F9; permite compilar antes de que aterricen A1/A2. */
type ContractWhatsapp = {
  findConnection: (businessId?: string | null) => Promise<{
    id: string;
    businessId: string | null;
    phoneNumberId: string;
    wabaId: string | null;
  } | null>;
  sender: (businessId?: string | null) => Promise<{
    source: "own" | "default";
    phoneNumberId: string;
    wabaId: string | null;
    accessToken: string;
  } | null>;
  send: (
    sender: { phoneNumberId: string; accessToken: string },
    message: {
      to: string;
      template: string;
      language: string;
      variables: readonly { name: string; text: string }[];
      callback?: string;
    },
  ) => Promise<{ ok: boolean; messageId: string | null }>;
};

/** Sábado al menos dos días adelante, en zona horaria del negocio. */
function nextSaturday(tz = TZ): string {
  let date = addDays(todayIn(tz), 2);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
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

const segmentOf = (options: {
  serviceId?: string;
  from?: string;
  to?: string;
  status?: string;
}) => ({
  ...(options.serviceId ? { serviceId: options.serviceId } : {}),
  ...(options.from ? { from: options.from } : {}),
  ...(options.to ? { to: options.to } : {}),
  ...(options.status ? { status: options.status } : {}),
});

const deliveriesOf = async (db: Db, campaignId: string): Promise<DbRows> =>
  execSql(db, sql`select * from message_deliveries where campaign_id = ${campaignId}`);

const campaignOf = async (db: Db, campaignId: string): Promise<DbRows> =>
  execSql(db, sql`select * from message_campaigns where id = ${campaignId}`);

const campaignIdOf = (body: JsonRow): string => {
  const id = body?.campaign?.id ?? body?.campaignId ?? body?.id;
  expect(id, JSON.stringify(body)).toBeTruthy();
  return String(id);
};

/** Dispara el sweeper sin esperar al timer del loop. */
async function deliverDue(owner: TestClient, base: string) {
  for (let tick = 0; tick < 5; tick++) {
    const res = await owner.post(`${base}/messages/deliver-due`, {});
    expect(res.status, `sweeper: ${JSON.stringify(res.body)}`).toBe(200);
    if (!res.body.sent) break;
  }
}

const MESSAGE =
  "Hola {{nombre}}, tu turno de {{servicio}} es el {{fecha}} a las {{hora}} (código {{codigo}}) en {{negocio}}. Si no querés recibir mensajes, respondé BAJA.";

/** Comercio con clientes y turnos repartidos por servicio, fecha, estado y baja. */
async function shop(options: { connect?: boolean } = {}) {
  const ctx = await makeApp();
  const { owner, app } = ctx;
  const business = await createBusiness(owner, {
    name: "Depilación LUNA",
    slug: "depilacion-luna",
    timezone: TZ,
    currency: "ARS",
    locale: "es",
  });
  const base = `/api/businesses/${business.id}`;
  expect((await owner.patch(base, { phone: "+54 11 5555 1234" })).status).toBe(200);
  if (options.connect) {
    await insertConnection(app.db, {
      businessId: business.id,
      phoneNumberId: "555555",
      wabaId: "666666",
      token: "token-luna",
    });
  }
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

  const ana = await addCustomer(app.db, business.id, "ana");
  const beto = await addCustomer(app.db, business.id, "beto", { email: null });
  const caro = await addCustomer(app.db, business.id, "caro");
  const dani = await addCustomer(app.db, business.id, "dani");
  const ema = await addCustomer(app.db, business.id, "ema");
  const fran = await addCustomer(app.db, business.id, "fran", { optOut: true });
  const gabi = await addCustomer(app.db, business.id, "gabi");

  // Ana tiene dos turnos en el segmento: la segmentación la deduplica y usa el último.
  const anaFirst = await addAppointment(
    app.db,
    business.id,
    ana.id,
    laser.id,
    laser.name,
    IN_FROM,
    "10:00",
  );
  const anaLast = await addAppointment(
    app.db,
    business.id,
    ana.id,
    laser.id,
    laser.name,
    IN_TO,
    "11:00",
  );
  await addAppointment(
    app.db,
    business.id,
    beto.id,
    laser.id,
    laser.name,
    addDays(TODAY, 5),
    "15:00",
  );
  await addAppointment(
    app.db,
    business.id,
    caro.id,
    manicura.id,
    manicura.name,
    addDays(TODAY, 4),
    "10:00",
  );
  await addAppointment(
    app.db,
    business.id,
    dani.id,
    laser.id,
    laser.name,
    addDays(TODAY, 6),
    "12:00",
    "cancelled",
  );
  await addAppointment(app.db, business.id, ema.id, laser.id, laser.name, OUT_DATE, "10:00");
  await addAppointment(
    app.db,
    business.id,
    fran.id,
    laser.id,
    laser.name,
    addDays(TODAY, 7),
    "10:00",
  );
  await addAppointment(
    app.db,
    business.id,
    gabi.id,
    laser.id,
    laser.name,
    addDays(TODAY, 4),
    "12:00",
  );

  return {
    ...ctx,
    business,
    base,
    laser,
    manicura,
    people: { ana, beto, caro, dani, ema, fran, gabi },
    codes: { anaFirst: anaFirst.code, anaLast: anaLast.code },
  };
}

describe("F9 — WhatsApp por negocio, teléfono obligatorio y correo solo formal", () => {
  it("exige teléfono en toda reserva aunque booking_form.phone haya quedado en optional/hidden", async () => {
    expect(DEFAULT_BOOKING_FORM.phone).toBe("required");
    for (const rule of ["optional", "hidden"] as const) {
      const form = { ...DEFAULT_BOOKING_FORM, phone: rule, email: "optional" as const };
      // La regla del formulario nunca puede debilitar el teléfono: se normaliza o se rechaza.
      const parsed = bookingFormSchema.safeParse(form as unknown);
      expect(parsed.success && parsed.data.phone !== "required", `regla ${rule}`).toBe(false);

      const details = bookingDetailsSchema(
        form as unknown as Parameters<typeof bookingDetailsSchema>[0],
        "AR",
      );
      const withoutPhone = details.safeParse({
        customer: { firstName: "Ana", lastName: "Pérez", email: "ana@example.com" },
        answers: {},
      });
      expect(withoutPhone.success, `sin teléfono con regla ${rule}`).toBe(false);
      const withPhone = details.safeParse({
        customer: { firstName: "Ana", lastName: "Pérez", phone: "11 2345-6789" },
        answers: {},
      });
      expect(withPhone.success, `con teléfono con regla ${rule}`).toBe(true);
      if (withPhone.success) expect(withPhone.data.customer.phone).toBe("+541123456789");
    }

    const { app, owner } = await makeApp();
    const business = await createBusiness(owner, {
      name: "Peluquería Sur",
      slug: "peluqueria-sur",
      timezone: TZ,
      currency: "ARS",
      locale: "es",
    });
    const base = `/api/businesses/${business.id}`;
    const service = (
      await owner.post(`${base}/services`, {
        name: "Corte",
        durationMin: 60,
        priceAmount: 15_000,
      })
    ).body.service as { id: string };

    // Intento de guardar una regla débil: se normaliza a required o se rechaza.
    const patch = await owner.patch(base, {
      bookingForm: { ...DEFAULT_BOOKING_FORM, phone: "hidden", email: "optional" },
    });
    expect([200, 400]).toContain(patch.status);
    if (patch.status === 200) {
      expect(patch.body.business.bookingForm.phone).toBe("required");
    }

    // Simula un booking_form legacy que quedó guardado con phone en hidden.
    await execSql(
      app.db,
      sql`update businesses
             set booking_form = ${JSON.stringify({ ...DEFAULT_BOOKING_FORM, phone: "hidden", email: "optional" })}::jsonb
           where id = ${business.id}`,
    );

    const visitor = app.client();
    const booking = (customer: Record<string, unknown>) =>
      visitor.post("/api/public/businesses/peluqueria-sur/bookings", {
        serviceId: service.id,
        resourceId: null,
        date: nextSaturday(),
        time: "10:00",
        customer,
      });

    const missing = await booking({
      firstName: "Ana",
      lastName: "Pérez",
      email: "ana@example.com",
    });
    expect([400, 422], JSON.stringify(missing.body)).toContain(missing.status);
    expect(JSON.stringify(missing.body)).toContain("phone");

    const valid = await booking({
      firstName: "Ana",
      lastName: "Pérez",
      phone: "+54 11 2345-6789",
    });
    expect(valid.status, `reserva con teléfono: ${JSON.stringify(valid.body)}`).toBe(201);
    const [saved] = await execSql(
      app.db,
      sql`select c.phone, c.email from customers c
             join appointments a on a.customer_id = c.id
            where a.business_id = ${business.id}`,
    );
    expect(saved?.phone).toBe("+541123456789");
    expect(saved?.email).toBeNull();
  });

  it("findConnection(businessId) y sender(businessId) aíslan la WABA de cada negocio", async () => {
    const { app, config, owner } = await makeApp();
    const businessA = await createBusiness(owner, {
      name: "Barbería A",
      slug: "barberia-a",
      timezone: TZ,
      currency: "ARS",
      locale: "es",
    });
    const businessB = await createBusiness(owner, {
      name: "Barbería B",
      slug: "barberia-b",
      timezone: TZ,
      currency: "ARS",
      locale: "es",
    });

    await insertConnection(app.db, {
      businessId: null,
      phoneNumberId: "100000",
      wabaId: "200000",
      token: "legacy-token",
    });
    await insertConnection(app.db, {
      businessId: businessA.id,
      phoneNumberId: "111111",
      wabaId: "222222",
      token: "token-a",
    });
    await insertConnection(app.db, {
      businessId: businessB.id,
      phoneNumberId: "333333",
      wabaId: "444444",
      token: "token-b",
    });

    const wa = createWhatsapp({ db: app.db, config }) as unknown as ContractWhatsapp;
    const connectionA = await wa.findConnection(businessA.id);
    const connectionB = await wa.findConnection(businessB.id);
    expect(connectionA?.phoneNumberId).toBe("111111");
    expect(connectionA?.businessId).toBe(businessA.id);
    expect(connectionB?.phoneNumberId).toBe("333333");
    expect(connectionB?.businessId).toBe(businessB.id);
    expect((await wa.findConnection())?.phoneNumberId).toBe("100000");

    const senderA = await wa.sender(businessA.id);
    const senderB = await wa.sender(businessB.id);
    expect(senderA).toMatchObject({
      source: "own",
      phoneNumberId: "111111",
      wabaId: "222222",
      accessToken: "token-a",
    });
    expect(senderB).toMatchObject({
      source: "own",
      phoneNumberId: "333333",
      wabaId: "444444",
      accessToken: "token-b",
    });
    expect(await wa.sender()).toMatchObject({ accessToken: "legacy-token" });
    if (!senderA || !senderB) return;

    const sentA = await wa.send(senderA, {
      to: "+54 9 11 4000-0001",
      template: "recordatorio_cita",
      language: "es_AR",
      variables: [{ name: "customer_name", text: "Ana" }],
    });
    const sentB = await wa.send(senderB, {
      to: "+54 9 11 4000-0002",
      template: "recordatorio_cita",
      language: "es_AR",
      variables: [{ name: "customer_name", text: "Beto" }],
    });
    expect(sentA.ok && sentA.messageId).toBeTruthy();
    expect(sentB.ok && sentB.messageId).toBeTruthy();
    expect(messageCalls().map((call) => [call.url, call.authorization])).toEqual([
      [`${GRAPH_BASE}/111111/messages`, "Bearer token-a"],
      [`${GRAPH_BASE}/333333/messages`, "Bearer token-b"],
    ]);
  });

  it("campaña whatsapp envía la plantilla aprobada con variables, dedupe y registra messageId/estado", async () => {
    const s = await shop({ connect: true });
    const { owner, app, base, laser, people, codes } = s;
    const segment = segmentOf({
      serviceId: laser.id,
      from: IN_FROM,
      to: IN_TO,
      status: "confirmed",
    });

    const created = await owner.post(`${base}/messages`, {
      name: "Recordatorio por Cloud",
      channel: "whatsapp",
      templateName: "recordatorio_cita",
      template_name: "recordatorio_cita",
      language: "es_AR",
      segment,
      message: MESSAGE,
    });
    expect(created.status, `crear campaña whatsapp: ${JSON.stringify(created.body)}`).toBe(201);
    const campaignId = campaignIdOf(created.body);
    const [campaign] = await campaignOf(app.db, campaignId);
    expect(campaign).toMatchObject({
      channel: "whatsapp",
      template_name: "recordatorio_cita",
      language: expect.stringMatching(/^es([_-]AR)?$/),
    });

    const before = await deliveriesOf(app.db, campaignId);
    // Ana (2 turnos) aparece una sola vez; Fran está dado de baja; el resto fuera del segmento.
    expect(before).toHaveLength(3);
    expect(new Set(before.map((row) => row.customer_id)).size).toBe(3);
    expect(before.map((row) => row.customer_id)).not.toContain(people.fran.id);
    expect(
      before.every((row) => row.dedupe_key === `msg:${campaignId}:${String(row.customer_id)}`),
    ).toBe(true);
    expect(graph.calls).toHaveLength(0);

    await deliverDue(owner, base);
    const calls = messageCalls();
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.body.to)).size).toBe(3);
    for (const call of calls) {
      expect(call.url).toBe(`${GRAPH_BASE}/555555/messages`);
      expect(call.authorization).toBe("Bearer token-luna");
      expect(call.body).toMatchObject({
        messaging_product: "whatsapp",
        to: expect.stringMatching(/^\d{8,15}$/),
        type: "template",
        template: {
          name: "recordatorio_cita",
          language: { code: expect.stringMatching(/^es([_-]AR)?$/) },
        },
      });
      expect(bodyParameters(call).length).toBeGreaterThan(0);
      expect(JSON.stringify(call.body)).not.toContain("{{");
      expect(JSON.stringify(call.body)).not.toContain(digits(people.fran.phone));
    }

    const anaCall = calls.find((call) => call.body.to === digits(people.ana.phone));
    expect(anaCall, "Ana debe recibir la plantilla").toBeTruthy();
    if (anaCall) {
      expect(paramsByName(anaCall).customer_name).toContain("Ana");
      expect(JSON.stringify(anaCall.body)).toContain(codes.anaLast);
      expect(JSON.stringify(anaCall.body)).not.toContain(codes.anaFirst);
    }

    const sent = await deliveriesOf(app.db, campaignId);
    expect(sent.every((row) => row.status === "sent")).toBe(true);
    expect(sent.every((row) => row.sent_at !== null)).toBe(true);
    expect(
      sent.every(
        (row) => typeof row.message_id === "string" && row.message_id.startsWith("wamid."),
      ),
    ).toBe(true);
    expect(sent.every((row) => row.error === null)).toBe(true);
    expect((await campaignOf(app.db, campaignId))[0]?.status).toBe("sent");

    // Un segundo barrido no reenvía: cada dedupe_key se procesa una sola vez.
    await deliverDue(owner, base);
    expect(messageCalls()).toHaveLength(3);
  });

  it("wa_me genera link prellenado sin envío automático", async () => {
    const s = await shop();
    const { owner, app, base, laser } = s;
    const created = await owner.post(`${base}/messages`, {
      name: "Difusión wa.me",
      channel: "wa_me",
      segment: segmentOf({ serviceId: laser.id, from: IN_FROM, to: IN_TO }),
      message: MESSAGE,
    });
    expect(created.status, `crear campaña wa_me: ${JSON.stringify(created.body)}`).toBe(201);
    const campaignId = campaignIdOf(created.body);
    const rows = await deliveriesOf(app.db, campaignId);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const row of rows) {
      expect(row.status).toBe("ready");
      expect(row.sent_at).toBeNull();
      const url = new URL(String(row.wa_me_url));
      expect(url.host).toBe("wa.me");
      expect(url.pathname).toMatch(/^\/\d{8,15}$/);
      const text = decodeURIComponent(url.searchParams.get("text") ?? "");
      expect(text).not.toContain("{{");
      expect(text).toContain("Depilación LUNA");
      expect(text).toContain("BAJA");
    }
    const anaRow = rows.find((row) => row.customer_id === s.people.ana.id);
    expect(
      decodeURIComponent(new URL(String(anaRow?.wa_me_url)).searchParams.get("text") ?? ""),
    ).toContain(s.codes.anaLast);

    await deliverDue(owner, base);
    expect(graph.calls).toHaveLength(0);
    expect((await deliveriesOf(app.db, campaignId)).every((row) => row.status === "ready")).toBe(
      true,
    );
  });

  it("rechaza el canal email en campañas y exige Cloud API conectada para whatsapp", async () => {
    expect(MESSAGE_CHANNELS).toEqual(["wa_me", "whatsapp"]);
    const s = await shop();
    const { owner, base, laser } = s;
    const segment = segmentOf({ serviceId: laser.id, from: IN_FROM, to: IN_TO });

    const rejected = await owner.post(`${base}/messages`, {
      name: "Difusión por correo",
      channel: "email",
      segment,
      message: MESSAGE,
    });
    expect([400, 422], JSON.stringify(rejected.body)).toContain(rejected.status);
    expect(JSON.stringify(rejected.body)).toMatch(/channel|validation_failed/);

    const noConnection = await owner.post(`${base}/messages`, {
      name: "Sin Cloud API",
      channel: "whatsapp",
      templateName: "recordatorio_cita",
      language: "es_AR",
      segment,
      message: MESSAGE,
    });
    expect(noConnection.status, JSON.stringify(noConnection.body)).toBe(409);
    expect(noConnection.body?.error?.code).toBe("whatsapp_not_connected");
  });

  it("customers.opt_out_messages excluye destinatarios en vista previa, creación y envío", async () => {
    const s = await shop({ connect: true });
    const { owner, app, base, laser, people } = s;
    const segment = segmentOf({
      serviceId: laser.id,
      from: IN_FROM,
      to: IN_TO,
      status: "confirmed",
    });

    const preview = await owner.post(`${base}/messages/preview`, { segment });
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body)).not.toContain(digits(people.fran.phone));
    expect(JSON.stringify(preview.body)).not.toContain("Fran");

    const created = await owner.post(`${base}/messages`, {
      name: "Baja respetada",
      channel: "whatsapp",
      templateName: "recordatorio_cita",
      language: "es_AR",
      segment,
      message: MESSAGE,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const campaignId = campaignIdOf(created.body);
    expect((await deliveriesOf(app.db, campaignId)).map((row) => row.customer_id)).not.toContain(
      people.fran.id,
    );

    // Si un cliente se da de baja entre la creación y el envío, el sweeper lo omite.
    await execSql(
      app.db,
      sql`update customers set opt_out_messages = true where id = ${people.gabi.id}`,
    );
    await deliverDue(owner, base);

    const calls = messageCalls();
    expect(calls.map((call) => call.body.to).sort()).toEqual(
      [digits(people.ana.phone), digits(people.beto.phone)].sort(),
    );
    const gabi = (await deliveriesOf(app.db, campaignId)).find(
      (row) => row.customer_id === people.gabi.id,
    );
    expect(gabi).toMatchObject({ status: "skipped", error: "opt_out" });
  });
});
