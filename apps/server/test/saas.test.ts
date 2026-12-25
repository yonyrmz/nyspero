import { addDays, todayIn, weekdayOf } from "@nyspero/core";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { domains, users } from "../src/db/schema.ts";
import { createAccount } from "../src/lib/accounts.ts";
import {
  createBusiness,
  createTestApp,
  setUpOwner,
  type TestApp,
  type TestClient,
} from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TZ = "America/Argentina/Buenos_Aires";
const DAY_MS = 24 * 60 * 60 * 1000;

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };
// biome-ignore lint/suspicious/noExplicitAny: superadmin rows have a shape defined by F2.
type JsonRow = Record<string, any>;

/**
 * Same host-aware client as tenant-isolation.test.ts: real Host + Origin on every method,
 * with its own cookie jar. No tenant resolution or cache invalidation is mocked.
 */
function hostClient(app: TestApp, host: string) {
  const cookies = new Map<string, string>();

  const request = async (
    method: string,
    endpoint: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<JsonResponse> => {
    const headers = new Headers({ host, origin: `https://${host}`, ...extra });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const res = await app.app.request(`${APP_URL}${endpoint}`, {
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
    get: (endpoint: string, extra?: Record<string, string>) =>
      request("GET", endpoint, undefined, extra),
    post: (endpoint: string, body: unknown = {}, extra?: Record<string, string>) =>
      request("POST", endpoint, body, extra),
    patch: (endpoint: string, body: unknown, extra?: Record<string, string>) =>
      request("PATCH", endpoint, body, extra),
    put: (endpoint: string, body: unknown) => request("PUT", endpoint, body),
    delete: (endpoint: string) => request("DELETE", endpoint),
  };
}

type HostClient = ReturnType<typeof hostClient>;

/** PGlite returns rows directly, node-postgres wraps them in { rows }. */
async function execSql(app: TestApp, statement: ReturnType<typeof sql>) {
  const result = (await app.db.execute(statement)) as unknown;
  return Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
}

/** Creates a superadmin account the honest way (password auth), then promotes its role. */
async function makeSuperadmin(app: TestApp) {
  const email = "superadmin@example.com";
  const password = "superadmin-password";
  const userId = await createAccount(app.auth, {
    name: "Superadmin",
    email,
    password,
  });
  await app.db.update(users).set({ role: "superadmin" }).where(eq(users.id, userId));
  const admin = app.client();
  const res = await admin.post("/api/auth/sign-in/email", { email, password });
  expect(res.status, `sign-in superadmin: ${JSON.stringify(res.body)}`).toBe(200);
  return admin;
}

async function setupSaas() {
  const app = await createTestApp();
  const owner = await setUpOwner(app);
  const admin = await makeSuperadmin(app);
  return { app, owner, admin };
}

type Registration = {
  apex: TestClient;
  res: JsonResponse;
  slug: string;
  nombre: string;
  email: string;
  password: string;
  host: string;
};

/** Sends both Spanish and English name keys: the contract names `nombre`. */
async function register(
  app: TestApp,
  overrides: Partial<{
    slug: string;
    nombre: string;
    email: string;
    password: string;
    cuit: string;
  }> = {},
): Promise<Registration> {
  const slug = overrides.slug ?? "barberia-norte";
  const nombre = overrides.nombre ?? "Barbería Norte";
  const email = overrides.email ?? "ana@barberianorte.com.ar";
  const password = overrides.password ?? "password-segura-123";
  const apex = app.client();
  const res = await apex.post("/api/registro", {
    nombre,
    name: nombre,
    slug,
    email,
    password,
    ...(overrides.cuit ? { cuit: overrides.cuit } : {}),
  });
  return { apex, res, slug, nombre, email, password, host: `${slug}.${APP_DOMAIN}` };
}

async function signedInTenant(app: TestApp, host: string, email: string, password: string) {
  const tenant = hostClient(app, host);
  const res = await tenant.post("/api/auth/sign-in/email", { email, password });
  expect(res.status, `sign-in en ${host}: ${JSON.stringify(res.body)}`).toBe(200);
  return tenant;
}

async function businessIdOf(client: TestClient | HostClient, slug: string) {
  const res = await client.get("/api/businesses");
  expect(res.status, `GET /api/businesses: ${JSON.stringify(res.body)}`).toBe(200);
  const rows: JsonRow[] = res.body.businesses ?? [];
  const row = rows.find((item) => item.slug === slug);
  expect(row, `el negocio ${slug} debería ser visible para su administrador`).toBeTruthy();
  if (!row) throw new Error(`el negocio ${slug} no aparece en /api/businesses`);
  return String(row.id);
}

async function superadminRow(admin: TestClient, id: string) {
  const res = await admin.get("/api/superadmin/businesses");
  expect(res.status, `GET /api/superadmin/businesses: ${JSON.stringify(res.body)}`).toBe(200);
  const rows: JsonRow[] = res.body.businesses ?? res.body.items ?? res.body.data ?? [];
  expect(Array.isArray(rows)).toBe(true);
  return rows.find((row) => row.id === id || row.businessId === id) ?? null;
}

/** Busca recursivamente una clave (camelCase o snake_case) en una respuesta anidada. */
function findKey(value: unknown, ...names: string[]): unknown {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findKey(item, ...names);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as JsonRow)) {
      if (names.includes(key) && child !== undefined) return child;
    }
    for (const child of Object.values(value as JsonRow)) {
      const found = findKey(child, ...names);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function expectSlugRejected(res: JsonResponse) {
  expect([400, 409], `slug rechazado: ${JSON.stringify(res.body)}`).toContain(res.status);
  expect(JSON.stringify(res.body)).toMatch(/slug|validation_failed/);
}

function customer(n: number) {
  return {
    firstName: "Ana",
    lastName: "Pérez",
    email: `cliente${n}@example.com`,
    phone: `+54 9 11 2345-67${String(n).padStart(2, "0")}`,
  };
}

/** Sábado al menos dos días adelante: horario por defecto 09:00–13:00 en `TZ`. */
function nextSaturday() {
  let date = addDays(todayIn(TZ), 2);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
}

const book = (
  client: TestClient,
  slug: string,
  serviceId: string,
  date: string,
  time: string,
  n: number,
) =>
  client.post(`/api/public/businesses/${slug}/bookings`, {
    serviceId,
    date,
    time,
    resourceId: null,
    customer: customer(n),
  });

async function createService(client: TestClient | HostClient, businessId: string, name = "Corte") {
  const res = await client.post(`/api/businesses/${businessId}/services`, {
    name,
    durationMin: 60,
    priceAmount: 15_000,
  });
  expect(res.status, `alta de servicio: ${JSON.stringify(res.body)}`).toBe(201);
  return String(res.body.service.id);
}

describe("SaaS F2 — registro, planes, trial, límites y superadmin", () => {
  it("registro self-service end-to-end crea negocio ARS, cuenta member, trial de 14 días y uso", async () => {
    const app = await createTestApp();
    const admin = await makeSuperadmin(app);

    const plans = await app.client().get("/api/planes");
    expect(plans.status).toBe(200);
    expect(Array.isArray(plans.body.plans)).toBe(true);
    for (const code of ["trial", "basico", "pro", "enterprise"]) {
      const plan = plans.body.plans.find((p: JsonRow) => p.codigo === code);
      expect(plan, `debe existir el plan ${code}`).toBeTruthy();
      expect(plan).toHaveProperty("precioMensualARS");
      expect(plan).toHaveProperty("maxTurnosMes");
      expect(plan).toHaveProperty("maxProfesionales");
    }

    const available = await app.client().get("/api/slug-disponible?slug=barberia-norte");
    expect(available.status).toBe(200);
    expect(available.body).toEqual({ disponible: true });

    const reg = await register(app);
    expect(reg.res.status, `POST /api/registro: ${JSON.stringify(reg.res.body)}`).toBe(201);
    expect(reg.res.body).toEqual({
      url: `https://${reg.slug}.${APP_DOMAIN}/admin?onboarding=1`,
    });

    // El owner de la instalación sigue siendo el de /api/setup: el registro no lo reemplaza.
    expect((await app.client().get("/api/setup")).body.needsSetup).toBe(true);
    const me = await reg.apex.get("/api/me");
    expect(me.body.user).toMatchObject({ email: reg.email, role: "member" });
    expect((await app.client().get("/api/slug-disponible?slug=barberia-norte")).body).toEqual({
      disponible: false,
    });

    const tenant = hostClient(app, reg.host);
    const host = await tenant.get("/api/host");
    expect(host.status).toBe(200);
    expect(host.body).toMatchObject({
      isApex: false,
      slug: reg.slug,
      origin: `https://${reg.host}`,
    });

    const signedIn = await signedInTenant(app, reg.host, reg.email, reg.password);
    const businessId = await businessIdOf(signedIn, reg.slug);
    const list = await signedIn.get("/api/businesses");
    expect(list.body.businesses[0]).toMatchObject({
      slug: reg.slug,
      name: reg.nombre,
      currency: "ARS",
      timezone: TZ,
      locale: "es",
      activa: true,
      access: { role: "admin" },
    });

    const row = await superadminRow(admin, businessId);
    expect(row, "el negocio registrado debe figurar en la consola superadmin").toBeTruthy();
    expect(JSON.stringify(row)).toContain("trial");
    const trialHasta = findKey(row, "trialHasta", "trial_hasta");
    expect(trialHasta, "la suscripción debe tener fecha de fin de trial").toBeTruthy();
    const daysLeft = (new Date(String(trialHasta)).getTime() - Date.now()) / DAY_MS;
    expect(daysLeft).toBeGreaterThan(13);
    expect(daysLeft).toBeLessThan(15);
    expect(Number(findKey(row, "turnosCreados", "turnos_creados") ?? 0)).toBe(0);
  });

  it("rechaza slugs duplicados, reservados y que colisionan con dominios", async () => {
    const { app, owner } = await setupSaas();
    const existing = await createBusiness(owner, {
      name: "Barbería Existente",
      slug: "barberia-existente",
      currency: "ARS",
      timezone: TZ,
    });
    await app.db.insert(domains).values({
      businessId: existing.id,
      hostname: `turnos-propios.${APP_DOMAIN}`,
      esPrincipal: false,
      estado: "activo",
    });

    for (const reserved of ["admin", "api", "setup", "nyspero", "www", "settings"]) {
      const res = await app.client().get(`/api/slug-disponible?slug=${reserved}`);
      expect(res.status, reserved).toBe(200);
      expect(res.body, reserved).toEqual({ disponible: false });
    }

    for (const slug of ["barberia-existente", "turnos-propios", "admin", "setup"]) {
      expect((await app.client().get(`/api/slug-disponible?slug=${slug}`)).body).toEqual({
        disponible: false,
      });
      const reg = await register(app, {
        slug,
        email: `intento-${slug}@example.com`,
      });
      expectSlugRejected(reg.res);
    }

    // Ningún intento rechazado dejó una sesión iniciada.
    expect((await app.client().get("/api/me")).status).toBe(401);
  });

  it("trial activo permite reservar; vencido bloquea con subscription_required y se puede renovar", async () => {
    const { app, admin } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status).toBe(201);
    const businessId = await businessIdOf(reg.apex, reg.slug);
    const serviceId = await createService(reg.apex, businessId);
    const date = nextSaturday();

    const first = await book(app.client(), reg.slug, serviceId, date, "09:00", 1);
    expect(first.status, `reserva con trial activo: ${JSON.stringify(first.body)}`).toBe(201);
    const row = await superadminRow(admin, businessId);
    expect(Number(findKey(row, "turnosCreados", "turnos_creados"))).toBeGreaterThanOrEqual(1);

    const expired = await admin.patch(`/api/superadmin/businesses/${businessId}`, {
      trialHasta: "2020-01-01T00:00:00.000Z",
    });
    expect(expired.status, `vencer trial: ${JSON.stringify(expired.body)}`).toBe(200);

    const blocked = await book(app.client(), reg.slug, serviceId, date, "10:00", 2);
    expect(blocked.status, `reserva con trial vencido: ${JSON.stringify(blocked.body)}`).toBe(402);
    expect(blocked.body.error?.code).toBe("subscription_required");

    // El límite también rige altas desde el panel del comercio.
    const newPro = await reg.apex.post(`/api/businesses/${businessId}/professionals`, {
      name: "Max",
      serviceIds: [serviceId],
    });
    expect(newPro.status, `alta con trial vencido: ${JSON.stringify(newPro.body)}`).toBe(402);
    expect(newPro.body.error?.code).toBe("subscription_required");

    const renewed = await admin.patch(`/api/superadmin/businesses/${businessId}`, {
      trialHasta: new Date(Date.now() + 14 * DAY_MS).toISOString(),
    });
    expect(renewed.status).toBe(200);
    const after = await book(app.client(), reg.slug, serviceId, date, "10:00", 2);
    expect(after.status, `reserva tras renovar trial: ${JSON.stringify(after.body)}`).toBe(201);
  });

  it("aplica límites reales de profesionales y turnos del plan (409 plan_limit_reached)", async () => {
    const { app, admin } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status).toBe(201);
    const businessId = await businessIdOf(reg.apex, reg.slug);

    // Límites acotados en el plan trial de esta base de pruebas, sin tocar el código ni la UI.
    await execSql(
      app,
      sql`update plans set max_turnos_mes = 2, max_profesionales = 1 where codigo = ${"trial"}`,
    );

    const serviceId = await createService(reg.apex, businessId);
    const firstPro = await reg.apex.post(`/api/businesses/${businessId}/professionals`, {
      name: "Max",
      serviceIds: [serviceId],
    });
    expect(firstPro.status, `primer profesional: ${JSON.stringify(firstPro.body)}`).toBe(201);
    const secondPro = await reg.apex.post(`/api/businesses/${businessId}/professionals`, {
      name: "Leo",
      serviceIds: [serviceId],
    });
    expect(secondPro.status, `segundo profesional: ${JSON.stringify(secondPro.body)}`).toBe(409);
    expect(secondPro.body.error?.code).toBe("plan_limit_reached");

    const date = nextSaturday();
    expect((await book(app.client(), reg.slug, serviceId, date, "09:00", 1)).status).toBe(201);
    expect((await book(app.client(), reg.slug, serviceId, date, "10:00", 2)).status).toBe(201);
    const third = await book(app.client(), reg.slug, serviceId, date, "11:00", 3);
    expect(third.status, `tercer turno del mes: ${JSON.stringify(third.body)}`).toBe(409);
    expect(third.body.error?.code).toBe("plan_limit_reached");

    const row = await superadminRow(admin, businessId);
    expect(Number(findKey(row, "turnosCreados", "turnos_creados"))).toBe(2);
  });

  it("suspender desde superadmin corta el host de inmediato y reactivar lo restaura", async () => {
    const { app, admin } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status).toBe(201);
    const businessId = await businessIdOf(reg.apex, reg.slug);

    // Se calienta la caché de resolución de host antes de suspender.
    const tenant = await signedInTenant(app, reg.host, reg.email, reg.password);
    expect((await tenant.get("/api/host")).body.slug).toBe(reg.slug);
    expect((await tenant.get("/api/businesses")).status).toBe(200);

    const suspend = await admin.patch(`/api/superadmin/businesses/${businessId}`, {
      activa: false,
    });
    expect(suspend.status, `suspender: ${JSON.stringify(suspend.body)}`).toBe(200);

    expect((await tenant.get("/api/host")).status).toBe(404);
    expect((await tenant.get(`/api/public/businesses/${reg.slug}`)).status).toBe(404);
    expect((await tenant.get("/api/businesses")).status).toBe(404);
    expect((await hostClient(app, reg.host).get("/api/host")).status).toBe(404);

    const audit = await admin.get("/api/superadmin/audit");
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body)).toContain(businessId);

    const activate = await admin.patch(`/api/superadmin/businesses/${businessId}`, {
      activa: true,
    });
    expect(activate.status, `reactivar: ${JSON.stringify(activate.body)}`).toBe(200);

    expect((await tenant.get("/api/host")).body.slug).toBe(reg.slug);
    expect((await tenant.get(`/api/public/businesses/${reg.slug}`)).status).toBe(200);
    // Tras reactivar se invalidaron los orígenes confiables: el host vuelve a aceptar login.
    const again = await signedInTenant(app, reg.host, reg.email, reg.password);
    expect((await again.get("/api/businesses")).status).toBe(200);
  });

  it("un member registrado no accede a /api/superadmin/*", async () => {
    const { app, admin } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status).toBe(201);
    const businessId = await businessIdOf(reg.apex, reg.slug);
    expect((await reg.apex.get("/api/me")).body.user.role).toBe("member");

    const attempts: [string, () => Promise<JsonResponse>][] = [
      ["GET businesses", () => reg.apex.get("/api/superadmin/businesses")],
      ["GET audit", () => reg.apex.get("/api/superadmin/audit")],
      [
        "POST businesses",
        () =>
          reg.apex.post("/api/superadmin/businesses", {
            nombre: "Otro",
            slug: "otro-comercio",
            email: "otro@example.com",
            password: "password-segura-123",
          }),
      ],
      [
        "PATCH businesses/:id",
        () => reg.apex.patch(`/api/superadmin/businesses/${businessId}`, { activa: false }),
      ],
      ["DELETE businesses/:id", () => reg.apex.delete(`/api/superadmin/businesses/${businessId}`)],
    ];
    for (const [label, call] of attempts) {
      const res = await call();
      expect(res.status, `member en superadmin ${label}: ${JSON.stringify(res.body)}`).toBe(403);
    }

    // Verifica que el mismo end-point sí responde para un superadmin.
    expect((await admin.get("/api/superadmin/businesses")).status).toBe(200);
    // Y que un anónimo tampoco entra.
    expect([401, 403]).toContain((await app.client().get("/api/superadmin/businesses")).status);
  });

  it("registro, planes y slug-disponible son solo de apex", async () => {
    const { app } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status).toBe(201);
    const tenant = hostClient(app, reg.host);

    const blocked: [string, JsonResponse][] = [
      [
        "POST /api/registro",
        await tenant.post("/api/registro", {
          nombre: "Inquilino",
          slug: "inquilino-foraneo",
          email: "inquilino@example.com",
          password: "password-segura-123",
        }),
      ],
      ["GET /api/planes", await tenant.get("/api/planes")],
      ["GET /api/slug-disponible", await tenant.get("/api/slug-disponible?slug=nuevo-slug")],
    ];
    for (const [label, res] of blocked) {
      expect([403, 404], `${label} en host de comercio: ${JSON.stringify(res.body)}`).toContain(
        res.status,
      );
    }

    // En apex (incluido www) el registro público sigue disponible.
    const apexWww = app.client();
    const ok = await apexWww.post(
      "/api/registro",
      {
        nombre: "Peluquería Sur",
        slug: "peluqueria-sur",
        email: "sur@example.com",
        password: "password-segura-123",
      },
      { host: `www.${APP_DOMAIN}`, origin: `https://www.${APP_DOMAIN}` },
    );
    expect(ok.status, `registro en www: ${JSON.stringify(ok.body)}`).toBe(201);
    expect(ok.body.url).toBe(`https://peluqueria-sur.${APP_DOMAIN}/admin?onboarding=1`);
  });

  it("superadmin da de alta manual, cambia estado y da de baja con auditoría", async () => {
    const { app, admin } = await setupSaas();
    const created = await admin.post("/api/superadmin/businesses", {
      nombre: "Alta Manual",
      name: "Alta Manual",
      slug: "alta-manual",
      email: "manual@example.com",
      password: "password-segura-123",
    });
    expect(created.status, `alta manual: ${JSON.stringify(created.body)}`).toBe(201);

    const host = hostClient(app, `alta-manual.${APP_DOMAIN}`);
    expect((await host.get("/api/host")).body.slug).toBe("alta-manual");
    const signedIn = await signedInTenant(
      app,
      `alta-manual.${APP_DOMAIN}`,
      "manual@example.com",
      "password-segura-123",
    );
    const businessId = await businessIdOf(signedIn, "alta-manual");
    const row = await superadminRow(admin, businessId);
    expect(row).toBeTruthy();
    const trialHasta = findKey(row, "trialHasta", "trial_hasta");
    expect(trialHasta).toBeTruthy();
    expect((new Date(String(trialHasta)).getTime() - Date.now()) / DAY_MS).toBeGreaterThan(13);

    const serviceId = await createService(signedIn, businessId);
    const cancel = await admin.patch(`/api/superadmin/businesses/${businessId}`, {
      estado: "cancelada",
    });
    expect(cancel.status, `cancelar suscripción: ${JSON.stringify(cancel.body)}`).toBe(200);
    const blocked = await book(app.client(), "alta-manual", serviceId, nextSaturday(), "09:00", 1);
    expect(blocked.status, `reserva con plan cancelado: ${JSON.stringify(blocked.body)}`).toBe(402);
    expect(blocked.body.error?.code).toBe("subscription_required");

    const deleted = await admin.delete(`/api/superadmin/businesses/${businessId}`);
    expect([200, 204]).toContain(deleted.status);
    expect((await host.get("/api/host")).status).toBe(404);
    const audit = await admin.get("/api/superadmin/audit");
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body)).toContain(businessId);
  });
});
