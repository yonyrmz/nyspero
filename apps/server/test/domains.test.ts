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
import { domains } from "../src/db/schema.ts";
import {
  createBusiness,
  OWNER,
  setUpOwner,
  TEST_GUARD_SETTINGS,
  type TestApp,
  type TestClient,
} from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const ZONE_ID = "zone-test";
const API_TOKEN = "cf-test-token";
const FALLBACK_HOSTNAME = "fallback.nyspero.com.ar";
const TEST_SECRET = "test-secret-that-is-long-enough-for-better-auth";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };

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

type CfRequest = {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
};

/**
 * Servidor HTTP local efímero que habla el contrato real de Cloudflare Custom Hostnames:
 * POST /zones/{zone}/custom_hostnames, GET y DELETE /zones/{zone}/custom_hostnames/{id}.
 * El cliente del server hace requests HTTP reales acá; nunca se llama a la API pública.
 */
function startCloudflareStub() {
  const records = new Map<string, CfRecord>();
  const requests: CfRequest[] = [];
  let seq = 0;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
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

      if (req.headers.authorization !== `Bearer ${API_TOKEN}`) {
        send(401, { success: false, errors: [{ code: 1000, message: "Invalid token" }] });
        return;
      }

      const base = `/zones/${ZONE_ID}/custom_hostnames`;
      if (url.pathname === base && req.method === "POST") {
        const input = body as { hostname?: string } | null;
        const hostname = input?.hostname ?? "";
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

  return new Promise<{
    url: string;
    records: Map<string, CfRecord>;
    requests: CfRequest[];
    sslStatus: (id: string, status: string) => void;
    close: () => Promise<void>;
    reset: () => void;
  }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("No se pudo abrir el stub de Cloudflare"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        records,
        requests,
        sslStatus: (id, status) => {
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
      });
    });
  });
}

type CloudflareStub = Awaited<ReturnType<typeof startCloudflareStub>>;
let cf: CloudflareStub;
let originalFetch: typeof globalThis.fetch;

/** Impide que un fallo de configuración llegue a api.cloudflare.com de verdad. */
beforeAll(async () => {
  cf = await startCloudflareStub();
  originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!target.startsWith(cf.url)) {
      throw new Error(`Intento de salir al exterior desde el cliente de Cloudflare: ${target}`);
    }
    return originalFetch(input, init);
  }) as typeof globalThis.fetch;
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await cf.close();
});

beforeEach(() => {
  cf.reset();
});

type DomainApp = TestApp & { config: Config };

async function makeDomainApp(options: { token?: string | null; zoneId?: string | null } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "nyspero-domains-"));
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL: APP_URL,
    APP_DOMAIN: APP_DOMAIN,
    DATA_DIR: dataDir,
    SECRET: TEST_SECRET,
    CLOUDFLARE_API_URL: cf.url,
    CLOUDFLARE_API_TOKEN: options.token === undefined ? API_TOKEN : (options.token ?? ""),
    CLOUDFLARE_ZONE_ID: options.zoneId === undefined ? ZONE_ID : (options.zoneId ?? ""),
    CF_FALLBACK_HOSTNAME: FALLBACK_HOSTNAME,
  });
  config.webDistDir = "/nonexistent";
  config.bookingGuard = TEST_GUARD_SETTINGS;
  const { db } = await openEmbeddedPostgres();
  const auth = createAuth({ db, config });
  const app = createApp({ db, auth, config, push: null, meter: null });
  return { app, db, auth, config, client: () => clientFor(app) } as DomainApp;
}

/** Cliente con Host y Origin explícitos y cookie jar, sin simular aislamiento alguno. */
function clientFor(
  target: DomainApp | ReturnType<typeof createApp>,
  host = "localhost:3000",
): TestClient {
  const hono = "app" in target ? target.app : target;
  const cookies = new Map<string, string>();

  const request = async (
    method: string,
    requestPath: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<JsonResponse> => {
    const origin = host === "localhost:3000" ? APP_URL : `https://${host}`;
    const headers = new Headers({ host, origin, ...extraHeaders });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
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

  const raw = async (method: string, requestPath: string, payload?: Uint8Array, type?: string) => {
    const origin = host === "localhost:3000" ? APP_URL : `https://${host}`;
    const headers = new Headers({ host, origin });
    if (type) headers.set("content-type", type);
    if (cookies.size > 0) {
      headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    return hono.request(`${APP_URL}${requestPath}`, { method, headers, body: payload });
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

const hostRequest = async (app: DomainApp, host: string, requestPath = "/api/host") => {
  const res = await app.app.request(`${APP_URL}${requestPath}`, { headers: { host } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

const jobHeaders = () => ({ "x-nyspero-job-key": process.env.JOB_SECRET || TEST_SECRET });

async function seedTwoBusinesses(app: DomainApp) {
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
  return { owner, A, B, serviceA, serviceB };
}

const base = (businessId: string) => `/api/businesses/${businessId}/domains`;

/** Crea un Custom Hostname real contra el stub y devuelve la fila persistida. */
async function createDomain(
  owner: TestClient,
  businessId: string,
  hostname: string,
): Promise<{
  id: string;
  cfHostnameId: string;
  verificationRecord: string;
  state: JsonResponse["body"];
}> {
  const res = await owner.post(base(businessId), { hostname });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    id: res.body.domain.id,
    cfHostnameId: res.body.domain.cfHostnameId,
    verificationRecord: res.body.domain.verificationRecord,
    state: res.body,
  };
}

async function activateDomain(
  app: DomainApp,
  owner: TestClient,
  businessId: string,
  domainId: string,
) {
  const [row] = await app.db.select().from(domains).where(eq(domains.id, domainId));
  if (!row?.cfHostnameId) throw new Error(`Sin cfHostnameId para ${domainId}`);
  cf.sslStatus(row.cfHostnameId, "active");
  const verify = await owner.post(`${base(businessId)}/${domainId}/verify`);
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  expect(verify.body.domain.estado).toBe("activo");
  return row;
}

describe("dominios propios (Cloudflare Custom Hostnames)", () => {
  it("sin CLOUDFLARE_API_TOKEN devuelve 503 cloudflare_not_configured y no crea filas", async () => {
    const app = await makeDomainApp({ token: null });
    const owner = await setUpOwner(app);
    const A = await createBusiness(owner, { name: "Barbería A", slug: "barberia-a" });

    const res = await owner.post(base(A.id), { hostname: "turnos.barberia-a.com.ar" });
    expect(res.status).toBe(503);
    expect(res.body.error?.code).toBe("cloudflare_not_configured");
    expect(await app.db.select().from(domains)).toHaveLength(0);
    expect(cf.requests).toHaveLength(0);
  });

  it("rechaza hostnames inválidos, reservados y duplicados", async () => {
    const app = await makeDomainApp();
    const { owner, A, B } = await seedTwoBusinesses(app);

    for (const hostname of [
      "",
      "no es un host",
      "http://turnos.barberia-a.com.ar",
      "-turnos.barberia-a.com.ar",
      "turnos.barberia-a",
      "203.0.113.10",
      "turnos..barberia-a.com.ar",
    ]) {
      const res = await owner.post(base(A.id), { hostname });
      expect(res.status, hostname).toBe(400);
      expect(res.body.error?.code, hostname).toBe("invalid_hostname");
    }

    for (const hostname of [
      APP_DOMAIN,
      `www.${APP_DOMAIN}`,
      FALLBACK_HOSTNAME,
      "localhost",
      `${A.slug}.${APP_DOMAIN}`,
      `${B.slug}.${APP_DOMAIN}`,
    ]) {
      const res = await owner.post(base(A.id), { hostname });
      expect(res.status, hostname).toBe(400);
      expect(res.body.error?.code, hostname).toBe("reserved_hostname");
    }
    expect(cf.requests).toHaveLength(0);

    const created = await createDomain(owner, A.id, "turnos.barberia-a.com.ar");
    const postCount = cf.requests.filter((r) => r.method === "POST").length;
    expect(postCount).toBe(1);

    // Duplicado en el mismo comercio y en otro comercio.
    for (const businessId of [A.id, B.id]) {
      const res = await owner.post(base(businessId), { hostname: "turnos.barberia-a.com.ar" });
      expect(res.status, businessId).toBe(409);
      expect(res.body.error?.code, businessId).toBe("domain_taken");
    }
    expect(await app.db.select().from(domains)).toHaveLength(1);
    expect(cf.requests.filter((r) => r.method === "POST")).toHaveLength(1);
    expect(created.cfHostnameId).toBeTruthy();
  });

  it("el alta guarda cfHostnameId, verificationRecord y verificando; el CNAME apunta al fallback", async () => {
    const app = await makeDomainApp();
    const { owner, A } = await seedTwoBusinesses(app);
    const hostname = "turnos.barberia-a.com.ar";

    const created = await createDomain(owner, A.id, hostname);
    expect(created.state.domain.estado).toBe("verificando");
    expect(created.state.domain.hostname).toBe(hostname);
    expect(created.state.domain.businessId).toBe(A.id);
    expect(created.state.verificationRecord).toBe(`_cf-custom-hostname.${hostname} TXT "cf-dcv-1"`);
    expect(created.state.cname).toEqual({
      hostname,
      type: "CNAME",
      target: FALLBACK_HOSTNAME,
    });

    const post = cf.requests.find((r) => r.method === "POST");
    expect(post?.path).toBe(`/zones/${ZONE_ID}/custom_hostnames`);
    expect(post?.authorization).toBe(`Bearer ${API_TOKEN}`);
    expect(post?.body).toEqual({ hostname, ssl: { method: "txt", type: "dv" } });
    expect(cf.records.get(created.cfHostnameId)?.hostname).toBe(hostname);

    const [row] = await app.db.select().from(domains).where(eq(domains.id, created.id));
    expect(row).toMatchObject({
      hostname,
      businessId: A.id,
      estado: "verificando",
      cfHostnameId: created.cfHostnameId,
      verificationRecord: `_cf-custom-hostname.${hostname} TXT "cf-dcv-1"`,
    });

    // Todavía no verificado: el host no resuelve.
    expect((await hostRequest(app, hostname)).status).toBe(404);
  });

  it("la verificación con SSL activo activa el host; un dominio pendiente sigue dando 404", async () => {
    const app = await makeDomainApp();
    const { owner, A } = await seedTwoBusinesses(app);
    const ready = await createDomain(owner, A.id, "turnos.barberia-a.com.ar");
    const pending = await createDomain(owner, A.id, "espera.barberia-a.com.ar");

    // Verificar antes de que Cloudflare emita el certificado no activa el dominio.
    const tooSoon = await owner.post(`${base(A.id)}/${ready.id}/verify`);
    expect(tooSoon.status).toBe(200);
    expect(tooSoon.body.domain.estado).toBe("verificando");
    expect((await hostRequest(app, ready.state.domain.hostname)).status).toBe(404);

    cf.sslStatus(ready.cfHostnameId, "active");
    const verified = await owner.post(`${base(A.id)}/${ready.id}/verify`);
    expect(verified.status).toBe(200);
    expect(verified.body.domain).toMatchObject({
      estado: "activo",
      sslStatus: "active",
      cfHostnameId: ready.cfHostnameId,
    });
    expect(verified.body.domain.verifiedAt).toBeTruthy();

    const info = await hostRequest(app, "turnos.barberia-a.com.ar");
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({
      isApex: false,
      slug: A.slug,
      name: A.name,
      origin: "https://turnos.barberia-a.com.ar",
    });

    const page = await hostRequest(
      app,
      "turnos.barberia-a.com.ar",
      `/api/public/businesses/${A.slug}`,
    );
    expect(page.status).toBe(200);
    expect(page.body.business.name).toBe(A.name);

    // El segundo dominio sigue verificando y no abre acceso.
    expect((await hostRequest(app, pending.state.domain.hostname)).status).toBe(404);

    // El origen del dominio activo queda confiable para login/sesión en ese host.
    const custom = clientFor(app, "turnos.barberia-a.com.ar");
    expect((await custom.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);
  });

  it("marcar un dominio como principal deja uno solo y genera links en ese host", async () => {
    const app = await makeDomainApp();
    const { owner, A } = await seedTwoBusinesses(app);
    const first = await createDomain(owner, A.id, "turnos.barberia-a.com.ar");
    const second = await createDomain(owner, A.id, "reservas.barberia-a.com.ar");

    // Un dominio no activo no puede ser principal.
    const notActive = await owner.post(`${base(A.id)}/${first.id}/principal`);
    expect(notActive.status).toBe(409);
    expect(notActive.body.error?.code).toBe("domain_not_active");

    await activateDomain(app, owner, A.id, first.id);
    await activateDomain(app, owner, A.id, second.id);

    const setFirst = await owner.post(`${base(A.id)}/${first.id}/principal`);
    expect(setFirst.status).toBe(200);
    expect(setFirst.body.domain.esPrincipal).toBe(true);

    const setSecond = await owner.post(`${base(A.id)}/${second.id}/principal`);
    expect(setSecond.status).toBe(200);
    expect(setSecond.body.domain.esPrincipal).toBe(true);

    const rows = await app.db.select().from(domains).where(eq(domains.businessId, A.id));
    expect(rows.filter((row) => row.esPrincipal).map((row) => row.hostname)).toEqual([
      "reservas.barberia-a.com.ar",
    ]);

    const custom = clientFor(app, "reservas.barberia-a.com.ar");
    expect((await custom.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);
    const invite = await custom.post(`/api/businesses/${A.id}/access`, {
      email: "principal@example.com",
    });
    expect(invite.status).toBe(201);
    expect(invite.body.inviteUrl).toMatch(/^https:\/\/reservas\.barberia-a\.com\.ar\/invite\//);
  });

  it("revocar elimina el Custom Hostname, borra la fila y corta el acceso de inmediato", async () => {
    const app = await makeDomainApp();
    const { owner, A } = await seedTwoBusinesses(app);
    const hostname = "turnos.barberia-a.com.ar";
    const domain = await createDomain(owner, A.id, hostname);
    await activateDomain(app, owner, A.id, domain.id);

    // Se resuelve una vez para poblar la caché de tenant antes de revocar.
    expect((await hostRequest(app, hostname)).status).toBe(200);

    const del = await owner.delete(`${base(A.id)}/${domain.id}`);
    expect(del.status).toBe(204);
    expect(cf.records.has(domain.cfHostnameId)).toBe(false);
    expect(
      cf.requests.some(
        (r) =>
          r.method === "DELETE" &&
          r.path === `/zones/${ZONE_ID}/custom_hostnames/${domain.cfHostnameId}`,
      ),
    ).toBe(true);
    expect(await app.db.select().from(domains).where(eq(domains.id, domain.id))).toHaveLength(0);

    // Sin caché rancia: el acceso se corta en el mismo instante.
    expect((await hostRequest(app, hostname)).status).toBe(404);
    expect((await hostRequest(app, hostname, `/api/public/businesses/${A.slug}`)).status).toBe(404);
  });

  it("un dominio de A no resuelve ni expone datos de B", async () => {
    const app = await makeDomainApp();
    const { owner, A, B, serviceB } = await seedTwoBusinesses(app);
    const hostname = "turnos.barberia-a.com.ar";
    const domainA = await createDomain(owner, A.id, hostname);
    await activateDomain(app, owner, A.id, domainA.id);

    const a = clientFor(app, hostname);
    expect((await a.post("/api/auth/sign-in/email", OWNER)).status).toBe(200);
    expect((await a.get("/api/host")).body.slug).toBe(A.slug);
    const publicA = await a.get(`/api/public/businesses/${A.slug}`);
    expect(publicA.status).toBe(200);
    expect(publicA.body.business.name).toBe(A.name);
    expect((await a.get(`/api/businesses/${A.id}/services`)).status).toBe(200);

    // El host propio de A no sirve la API pública ni los datos de B.
    expect((await a.get(`/api/public/businesses/${B.slug}`)).status).toBe(404);
    expect((await a.get(`/api/businesses/${B.id}`)).status).toBe(404);
    expect((await a.get(`/api/businesses/${B.id}/services`)).status).toBe(404);
    expect((await a.delete(`/api/businesses/${B.id}/services/${serviceB.id}`)).status).toBe(404);

    // B no puede verificar ni revocar el dominio de A por id directo.
    expect((await owner.post(`${base(B.id)}/${domainA.id}/verify`)).status).toBe(404);
    expect((await owner.post(`${base(B.id)}/${domainA.id}/principal`)).status).toBe(404);
    expect((await owner.delete(`${base(B.id)}/${domainA.id}`)).status).toBe(404);
    const [row] = await app.db.select().from(domains).where(eq(domains.id, domainA.id));
    expect(row?.businessId).toBe(A.id);
    expect(row?.estado).toBe("activo");

    // El host de B sigue resolviendo a B.
    expect((await hostRequest(app, `${B.slug}.${APP_DOMAIN}`)).body.slug).toBe(B.slug);
  });

  it("el endpoint de reconciliación sincroniza estados reales con Cloudflare", async () => {
    const app = await makeDomainApp();
    const { owner, A } = await seedTwoBusinesses(app);
    const pending = await createDomain(owner, A.id, "turnos.barberia-a.com.ar");
    const vanished = await createDomain(owner, A.id, "vieja.barberia-a.com.ar");

    // Sin la clave del job, nadie puede disparar el reconciliador.
    expect((await owner.post("/api/jobs/reconcile")).status).toBe(401);

    cf.sslStatus(pending.cfHostnameId, "active");
    cf.records.delete(vanished.cfHostnameId); // Cloudflare dio de baja el Custom Hostname

    const res = await owner.post("/api/jobs/reconcile", {}, jobHeaders());
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ ok: true, checked: 2, activated: 1, revoked: 1 });

    const rows = await app.db.select().from(domains).where(eq(domains.businessId, A.id));
    const byHost = new Map(rows.map((row) => [row.hostname, row]));
    expect(byHost.get("turnos.barberia-a.com.ar")?.estado).toBe("activo");
    expect(byHost.get("turnos.barberia-a.com.ar")?.sslStatus).toBe("active");
    expect(byHost.get("vieja.barberia-a.com.ar")?.estado).toBe("revocado");

    expect((await hostRequest(app, "turnos.barberia-a.com.ar")).body.slug).toBe(A.slug);
    expect((await hostRequest(app, "vieja.barberia-a.com.ar")).status).toBe(404);
  });
});
