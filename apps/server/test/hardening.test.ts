import { readdirSync, readFileSync } from "node:fs";
import { getTableColumns, getTableName, isTable, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { services } from "../src/db/schema.ts";
import { createBusiness, createTestApp, setUpOwner } from "./helpers.ts";

const APP_URL = "http://localhost:3000";
const APP_DOMAIN = "nyspero.com.ar";
const TZ = "America/Argentina/Buenos_Aires";

// biome-ignore lint/suspicious/noExplicitAny: tests inspect JSON bodies ad hoc.
type JsonResponse = { status: number; body: any };

type WithBusiness = <T>(db: Db, businessId: string, fn: (tx: Db) => Promise<T>) => Promise<T>;

const MIGRATION_URL = new URL("../drizzle/0042_rls.sql", import.meta.url);
const WITH_BUSINESS_CANDIDATES = [
  "../src/db/rls.ts",
  "../src/lib/rls.ts",
  "../src/db/client.ts",
  "../src/lib/tenant.ts",
];

/** Carga un módulo del server sin fijar de antemano dónde vive el helper de RLS. */
async function importModule(path: string): Promise<Record<string, unknown>> {
  return (await import(/* @vite-ignore */ path)) as Record<string, unknown>;
}

async function loadWithBusiness(): Promise<{ fn: WithBusiness; source: string }> {
  for (const candidate of WITH_BUSINESS_CANDIDATES) {
    try {
      const mod = await importModule(candidate);
      if (typeof mod.withBusiness === "function") {
        const source = readFileSync(new URL(candidate, import.meta.url), "utf8");
        return { fn: mod.withBusiness as WithBusiness, source };
      }
    } catch {
      // Se prueba el siguiente módulo candidato.
    }
  }
  throw new Error("No se encontró withBusiness en los módulos candidatos del server");
}

/** PGlite devuelve filas directas; node-postgres las envuelve en { rows }. */
async function readRows(db: Db, statement: ReturnType<typeof sql>) {
  const result = (await db.execute(statement)) as unknown;
  return Array.isArray(result)
    ? (result as Record<string, unknown>[])
    : ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
}

const currentBusinessId = async (db: Db) => {
  const rows = await readRows(
    db,
    sql`select current_setting('app.business_id', true) as business_id`,
  );
  return String(rows[0]?.business_id ?? "");
};

/** Todas las tablas del esquema que tienen columna business_id, sacadas de Drizzle. */
function tablesWithBusinessId(): string[] {
  return Object.values(schema)
    .filter((item): item is typeof schema.businesses => isTable(item))
    .filter((table) => "businessId" in getTableColumns(table))
    .map((table) => getTableName(table))
    .sort();
}

function migrationStatements(): string[] {
  const folder = new URL("../drizzle/", import.meta.url);
  return readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .flatMap((name) =>
      readFileSync(new URL(name, folder), "utf8")
        .split("--> statement-breakpoint")
        .map((statement) => statement.trim())
        .filter(Boolean),
    );
}

/** Cliente con Host y Origin de cada tenant, con cookie jar propia. */
function hostClient(app: Awaited<ReturnType<typeof createTestApp>>["app"], host: string) {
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
      headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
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
    get: (endpoint: string, extra?: Record<string, string>) =>
      request("GET", endpoint, undefined, extra),
    post: (endpoint: string, body: unknown = {}, extra?: Record<string, string>) =>
      request("POST", endpoint, body, extra),
    patch: (endpoint: string, body: unknown) => request("PATCH", endpoint, body),
    put: (endpoint: string, body: unknown) => request("PUT", endpoint, body),
    delete: (endpoint: string) => request("DELETE", endpoint),
  };
}

describe("hardening F3 — RLS PostgreSQL y withBusiness", () => {
  it("la migración 0042 crea los roles nyspero_app (NOBYPASSRLS) y nyspero_admin", () => {
    const sqlText = readFileSync(MIGRATION_URL, "utf8");
    expect(sqlText).toMatch(/CREATE\s+ROLE\s+nyspero_app[\s\S]*?NOBYPASSRLS/i);
    expect(sqlText).toMatch(/CREATE\s+ROLE\s+nyspero_admin/i);
    expect(sqlText).toMatch(/GRANT\s+[^;]*nyspero_app/i);
  });

  it("las migraciones habilitan y fuerzan RLS con políticas USING/WITH CHECK sobre app.business_id en TODA tabla con business_id", () => {
    const expected = tablesWithBusinessId();
    expect(expected.length).toBeGreaterThan(20);
    const statements = migrationStatements();
    const sqlText = statements.join("\n--> statement-breakpoint\n");

    for (const table of expected) {
      const quoted = `"${table}"`;
      expect(sqlText, `${table}: ENABLE ROW LEVEL SECURITY`).toMatch(
        new RegExp(
          `ALTER\\s+TABLE\\s+(?:public\\.)?${quoted}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`,
          "i",
        ),
      );
      expect(sqlText, `${table}: FORCE ROW LEVEL SECURITY`).toMatch(
        new RegExp(
          `ALTER\\s+TABLE\\s+(?:public\\.)?${quoted}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`,
          "i",
        ),
      );

      const policies = statements.filter((st) =>
        new RegExp(
          `CREATE\\s+POLICY\\s+(?:"[\\w-]+"|[\\w-]+)\\s+ON\\s+(?:public\\.)?${quoted}`,
          "i",
        ).test(st),
      );
      expect(policies.length, `${table}: al menos una política`).toBeGreaterThan(0);
      const valid = policies.filter((st) => {
        const using = /USING\s*\(/i.exec(st);
        const withCheck = /WITH\s+CHECK\s*\(/i.exec(st);
        if (!using || !withCheck) return false;
        const usingExpr = st.slice(using.index, withCheck.index);
        const checkExpr = st.slice(withCheck.index);
        const setting = /current_setting\(\s*'app\.business_id'\s*,\s*true\s*\)/;
        return setting.test(usingExpr) && setting.test(checkExpr);
      });
      expect(
        valid.length,
        `${table}: política con current_setting en USING y WITH CHECK`,
      ).toBeGreaterThan(0);
    }
  });

  it("withBusiness fija app.business_id con SET LOCAL, aísla A/B y restaura el valor al salir", async () => {
    const { fn: withBusiness, source } = await loadWithBusiness();
    expect(
      source,
      "withBusiness debe fijar app.business_id con SET LOCAL / set_config(..., true)",
    ).toMatch(
      /(SET\s+LOCAL\s+app\.business_id|set_config\(\s*'app\.business_id'[^)]*,\s*true\s*\))/i,
    );
    expect(source).toMatch(/db\.transaction\s*\(/);

    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const A = await createBusiness(owner, {
      name: "Barbería A",
      slug: "barberia-a",
      currency: "ARS",
      timezone: TZ,
    });
    const B = await createBusiness(owner, {
      name: "Spa B",
      slug: "spa-b",
      currency: "ARS",
      timezone: TZ,
    });
    for (const [business, name] of [
      [A, "Corte A"],
      [B, "Masaje B"],
    ] as const) {
      const created = await owner.post(`/api/businesses/${business.id}/services`, {
        name,
        durationMin: 30,
        priceAmount: 15_000,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
    }

    expect(await currentBusinessId(app.db)).toBe("");

    const inA = await withBusiness(app.db, A.id, async (tx) => {
      expect(await currentBusinessId(tx)).toBe(A.id);
      return tx
        .select({ id: services.id, name: services.name })
        .from(services)
        .where(sql`${services.businessId} = current_setting('app.business_id', true)`);
    });
    expect(inA.map((row) => row.name)).toEqual(["Corte A"]);
    expect(await currentBusinessId(app.db)).toBe("");

    const inB = await withBusiness(app.db, B.id, async (tx) => {
      expect(await currentBusinessId(tx)).toBe(B.id);
      return tx
        .select({ id: services.id, name: services.name })
        .from(services)
        .where(sql`${services.businessId} = current_setting('app.business_id', true)`);
    });
    expect(inB.map((row) => row.name)).toEqual(["Masaje B"]);
    expect(await currentBusinessId(app.db)).toBe("");

    // Un error dentro de la transacción no deja el setting colgado fuera de ella.
    await expect(
      withBusiness(app.db, A.id, async (tx) => {
        expect(await currentBusinessId(tx)).toBe(A.id);
        throw new Error("fallo controlado");
      }),
    ).rejects.toThrow("fallo controlado");
    expect(await currentBusinessId(app.db)).toBe("");
  });
});

describe("hardening F3 — /api/health con DB", () => {
  it("informa ok y estado real de la base conectada", async () => {
    const app = await createTestApp();
    const res = await app.client().get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.db).toBeDefined();
    const db = res.body.db;
    if (typeof db === "string") expect(db.toLowerCase()).toMatch(/ok|up|connected|healthy/);
    else if (db && typeof db === "object") expect(db.ok ?? db.up ?? true).toBe(true);
    else expect(db).toBe(true);
  });

  it("detecta una base caída y no responde ok", async () => {
    const app = await createTestApp();
    const original = app.db.execute.bind(app.db);
    // Sólo se rompe el chequeo de DB de /api/health; el resto de la app sigue intacto.
    app.db.execute = (async () => {
      throw new Error("database unavailable");
    }) as unknown as typeof app.db.execute;
    try {
      const res = await app.client().get("/api/health");
      expect([200, 500, 503]).toContain(res.status);
      expect(res.body.ok).toBe(false);
      expect(String(res.body.db)).toMatch(/down|error|unavailable|false|disconnected/i);
    } finally {
      app.db.execute = original;
    }
  });
});

describe("hardening F3 — rate limit por tenant", () => {
  it("agota el límite de un tenant sin bloquear a otro desde la misma IP", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const A = await createBusiness(owner, {
      name: "Barbería A",
      slug: "barberia-a",
      currency: "ARS",
      timezone: TZ,
    });
    const B = await createBusiness(owner, {
      name: "Spa B",
      slug: "spa-b",
      currency: "ARS",
      timezone: TZ,
    });
    const hostA = hostClient(app.app, `${A.slug}.${APP_DOMAIN}`);
    const hostB = hostClient(app.app, `${B.slug}.${APP_DOMAIN}`);
    const wrong = { email: "nadie@example.com", password: "clave-incorrecta" };

    let limited = false;
    for (let i = 0; i < 150; i++) {
      const res = await hostA.post("/api/auth/sign-in/email", wrong);
      if (res.status === 429) {
        limited = true;
        expect(res.body.error?.code).toMatch(/too_many|rate_limit/i);
        break;
      }
      expect([200, 401, 400]).toContain(res.status);
    }
    expect(limited, "el límite por tenant debe activarse tras intentos repetidos").toBe(true);

    // La misma IP no queda bloqueada en el otro tenant: el límite no es global.
    const other = await hostB.post("/api/auth/sign-in/email", wrong);
    expect(other.status, JSON.stringify(other.body)).not.toBe(429);
    expect([200, 401, 400]).toContain(other.status);
  });

  it("limita las reservas públicas por tenant sin afectar a otro comercio", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const A = await createBusiness(owner, {
      name: "Barbería A",
      slug: "barberia-a",
      currency: "ARS",
      timezone: TZ,
    });
    const B = await createBusiness(owner, {
      name: "Spa B",
      slug: "spa-b",
      currency: "ARS",
      timezone: TZ,
    });
    const hostA = hostClient(app.app, `${A.slug}.${APP_DOMAIN}`);
    const hostB = hostClient(app.app, `${B.slug}.${APP_DOMAIN}`);

    // El límite por tenant se aplica antes de validar el cuerpo: no hace falta resolver puzzle.
    let limited = false;
    for (let i = 0; i < 220; i++) {
      const res = await hostA.post(`/api/public/businesses/${A.slug}/bookings`, {});
      if (res.status === 429) {
        limited = true;
        expect(res.body.error?.code).toMatch(/too_many|rate_limit/i);
        break;
      }
      expect([400, 402, 409]).toContain(res.status);
    }
    expect(limited, "las reservas públicas deben limitarse por tenant").toBe(true);

    const other = await hostB.post(`/api/public/businesses/${B.slug}/bookings`, {});
    expect(other.status, JSON.stringify(other.body)).not.toBe(429);
    expect([400, 402, 409]).toContain(other.status);
  });

  it("mantiene el límite por IP/email en /api/registro", async () => {
    const app = await createTestApp();
    const apex = app.client();
    let limited = false;
    for (let i = 0; i < 30; i++) {
      const res = await apex.post("/api/registro", {
        nombre: `Comercio ${i}`,
        slug: `comercio-limit-${i}`,
        email: `limit-${i}@example.com`,
        password: "password-segura-123",
      });
      if (res.status === 429) {
        limited = true;
        expect(res.body.error?.code).toMatch(/too_many|rate_limit/i);
        break;
      }
      expect([201, 400, 409]).toContain(res.status);
    }
    expect(limited, "/api/registro debe limitar intentos repetidos desde la misma IP").toBe(true);
  });
});
