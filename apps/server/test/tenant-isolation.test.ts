import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { businesses, domains, services } from "../src/db/schema.ts";
import {
  addMember,
  createBusiness,
  createTestApp,
  OWNER,
  setUpOwner,
  type TestApp,
} from "./helpers.ts";

const APP_URL = "http://localhost:3000";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };

/**
 * TestClient.get/post accept extra headers, but patch/put/delete don't. This client talks
 * to the real Hono app with an explicit Host (and the matching Origin) on every method,
 * keeping a cookie jar like a browser on that host. No isolation is mocked here.
 */
function hostClient(app: TestApp, host: string) {
  const cookies = new Map<string, string>();

  const request = async (
    method: string,
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<JsonResponse> => {
    const headers = new Headers({ host, origin: `https://${host}`, ...extra });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const res = await app.app.request(`${APP_URL}${path}`, {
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
    get: (path: string, extra?: Record<string, string>) => request("GET", path, undefined, extra),
    post: (path: string, body: unknown = {}, extra?: Record<string, string>) =>
      request("POST", path, body, extra),
    patch: (path: string, body: unknown, extra?: Record<string, string>) =>
      request("PATCH", path, body, extra),
    put: (path: string, body: unknown) => request("PUT", path, body),
    delete: (path: string) => request("DELETE", path),
  };
}

/** Un request cruzado debe ser rechazado como no autorizado o inexistente, nunca servido. */
function expectRefused(status: number, allowed: number[] = [401, 403, 404]) {
  expect(
    allowed.includes(status),
    `status ${status} debería ser uno de ${allowed.join(", ")}`,
  ).toBe(true);
}

const cookieOf = (client: ReturnType<typeof hostClient>) =>
  [...client.cookies].map(([name, value]) => `${name}=${value}`).join("; ");

/** A draft webhook flow: its test payload carries every link built for the request's origin. */
const LINK_FLOW = {
  name: "Enlaces",
  trigger: "created",
  actions: [{ id: "hook", type: "webhook", url: "http://127.0.0.1:1/hook" }],
};

async function twoBusinesses() {
  const app = await createTestApp();
  const owner = await setUpOwner(app);
  const A = await createBusiness(owner, {
    name: "Barbería A",
    slug: "barberia-a",
    currency: "ARS",
    timezone: "America/Argentina/Buenos_Aires",
  });
  const B = await createBusiness(owner, {
    name: "Spa B",
    slug: "spa-b",
    currency: "ARS",
    timezone: "America/Argentina/Buenos_Aires",
  });
  const serviceA = (
    await owner.post(`/api/businesses/${A.id}/services`, {
      name: "Corte A",
      durationMin: 30,
      priceAmount: 15_000,
    })
  ).body.service;
  const serviceB = (
    await owner.post(`/api/businesses/${B.id}/services`, {
      name: "Masaje B",
      durationMin: 60,
      priceAmount: 30_000,
    })
  ).body.service;
  return {
    app,
    owner,
    A,
    B,
    serviceA,
    serviceB,
    hostA: `${A.slug}.nyspero.com.ar`,
    hostB: `${B.slug}.nyspero.com.ar`,
  };
}

describe("aislamiento entre comercios por host", () => {
  it("el host de A no lee ni modifica datos de B por id directo (sesión y API key)", async () => {
    const { app, A, B, serviceB, hostA } = await twoBusinesses();
    const a = hostClient(app, hostA);
    expect((await a.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);

    // En su propio host A ve y edita lo suyo.
    expect((await a.get(`/api/businesses/${A.id}/services`)).status).toBe(200);
    expect((await a.patch(`/api/businesses/${A.id}`, { name: "Barbería A Nueva" })).status).toBe(
      200,
    );

    // Por id directo, ni lectura ni escritura de B.
    expect((await a.get(`/api/businesses/${B.id}`)).status).toBe(404);
    expect((await a.get(`/api/businesses/${B.id}/services`)).status).toBe(404);
    expect((await a.patch(`/api/businesses/${B.id}`, { name: "Hackeada" })).status).toBe(404);
    expect(
      (
        await a.post(`/api/businesses/${B.id}/services`, {
          name: "Inyectado",
          durationMin: 30,
          priceAmount: 1_000,
        })
      ).status,
    ).toBe(404);
    expect((await a.delete(`/api/businesses/${B.id}/services/${serviceB.id}`)).status).toBe(404);

    // La base de datos de B quedó intacta.
    const [storedB] = await app.db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, B.id));
    expect(storedB?.name).toBe("Spa B");
    const rowsB = await app.db
      .select({ id: services.id })
      .from(services)
      .where(eq(services.businessId, B.id));
    expect(rowsB.map((row) => row.id)).toEqual([serviceB.id]);

    // Una API key admin de A tampoco alcanza a B desde el host de A.
    const key = (await a.post(`/api/businesses/${A.id}/api-keys`, { name: "Admin", kind: "admin" }))
      .body.token;
    const bearer = { authorization: `Bearer ${key}` };
    expect((await a.get(`/api/businesses/${A.id}/services`, bearer)).status).toBe(200);
    expectRefused((await a.get(`/api/businesses/${B.id}/services`, bearer)).status, [401, 404]);
    expectRefused(
      (
        await a.post(
          `/api/businesses/${B.id}/services`,
          { name: "Inyectado", durationMin: 30, priceAmount: 1_000 },
          bearer,
        )
      ).status,
      [401, 404],
    );
  });

  it("el host de A no expone la API pública de B", async () => {
    const { app, A, B, hostA } = await twoBusinesses();
    const a = hostClient(app, hostA);

    const own = await a.get(`/api/public/businesses/${A.slug}`);
    expect(own.status).toBe(200);
    expect(own.body.business.name).toBe(A.name);

    for (const path of [
      `/api/public/businesses/${B.slug}`,
      `/api/public/businesses/${B.slug}/challenge`,
      `/api/public/businesses/${B.slug}/availability`,
    ]) {
      const res = await a.get(path);
      expect(res.status, path).toBe(404);
    }

    // En apex la compatibilidad por slug sigue funcionando.
    const apex = await app.client().get(`/api/public/businesses/${B.slug}`);
    expect(apex.status).toBe(200);
    expect(apex.body.business.name).toBe(B.name);
  });

  it("la sesión y el token de A no sirven en el host de B", async () => {
    const { app, owner, A, B, hostA, hostB } = await twoBusinesses();
    await addMember(app, owner, A.id, "solo-a@example.com");

    // Un miembro con acceso únicamente a A inicia sesión en el host de A.
    const a = hostClient(app, hostA);
    expect(
      (
        await a.post("/api/auth/sign-in/email", {
          email: "solo-a@example.com",
          password: "client-password",
        })
      ).status,
    ).toBe(200);
    expect((await a.get(`/api/businesses/${A.id}`)).status).toBe(200);
    const sessionCookie = cookieOf(a);

    const b = hostClient(app, hostB);
    expect((await b.get("/api/host")).body.slug).toBe(B.slug);
    expectRefused((await b.get(`/api/businesses/${A.id}`, { cookie: sessionCookie })).status);
    expectRefused(
      (await b.patch(`/api/businesses/${A.id}`, { name: "Movida" }, { cookie: sessionCookie }))
        .status,
    );

    // Un admin de A tampoco puede usar su API key en el host de B.
    const key = (await a.post(`/api/businesses/${A.id}/api-keys`, { name: "Admin", kind: "admin" }))
      .body.token;
    const bearer = { authorization: `Bearer ${key}` };
    expectRefused((await b.get(`/api/businesses/${A.id}/services`, bearer)).status, [401, 404]);
    expectRefused((await b.get(`/api/businesses/${B.id}/services`, bearer)).status, [401, 404]);
  });

  it("los links generados usan el origin del host de cada comercio", async () => {
    const { app, A, B, hostA, hostB } = await twoBusinesses();
    const a = hostClient(app, hostA);
    const b = hostClient(app, hostB);
    expect((await a.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);
    expect((await b.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);

    const inviteA = await a.post(`/api/businesses/${A.id}/access`, {
      email: "invitada-a@example.com",
    });
    expect(inviteA.status).toBe(201);
    expect(inviteA.body.inviteUrl).toMatch(new RegExp(`^https://${hostA}/invite/[\\w-]{40,}$`));
    expect(inviteA.body.inviteUrl).not.toContain("localhost:3000");

    const inviteB = await b.post(`/api/businesses/${B.id}/access`, {
      email: "invitada-b@example.com",
    });
    expect(inviteB.status).toBe(201);
    expect(inviteB.body.inviteUrl).toMatch(new RegExp(`^https://${hostB}/invite/[\\w-]{40,}$`));
    expect(inviteB.body.inviteUrl).not.toContain("localhost:3000");

    // Desde A no se puede generar un enlace de invitación para B.
    expect(
      (await a.post(`/api/businesses/${B.id}/access`, { email: "x@example.com" })).status,
    ).toBe(404);

    // Los links de los mensajes (booking_page, survey_link) toman el origin del request.
    const testA = await a.post(`/api/businesses/${A.id}/automations/test`, {
      automation: LINK_FLOW,
    });
    expect(testA.status).toBe(200);
    expect(testA.body.results[0].payload.business.booking_page).toBe(`https://${hostA}/${A.slug}`);
    const testB = await b.post(`/api/businesses/${B.id}/automations/test`, {
      automation: LINK_FLOW,
    });
    expect(testB.status).toBe(200);
    expect(testB.body.results[0].payload.business.booking_page).toBe(`https://${hostB}/${B.slug}`);

    // Un dominio propio activo también define el origin de los links.
    await app.db.insert(domains).values({
      businessId: B.id,
      hostname: "turnos.spab.test",
      esPrincipal: false,
      estado: "activo",
    });
    // La escritura directa en DB equivale al cambio de estado que haría la ruta de dominios.
    app.auth.invalidateTrustedOrigins();
    const custom = hostClient(app, "turnos.spab.test");
    expect((await custom.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);
    const customInvite = await custom.post(`/api/businesses/${B.id}/access`, {
      email: "dominio@example.com",
    });
    expect(customInvite.status).toBe(201);
    expect(customInvite.body.inviteUrl).toMatch(/^https:\/\/turnos\.spab\.test\/invite\//);
  });
});
