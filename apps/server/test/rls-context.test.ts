import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openEmbeddedPostgres, runWithTenant } from "../src/db/client.ts";
import { withBusiness } from "../src/lib/rls.ts";
import { createTestApp, setUpOwner, type TestApp, type TestClient } from "./helpers.ts";

// biome-ignore lint/suspicious/noExplicitAny: respuestas JSON inspeccionadas ad hoc.
type JsonResponse = { status: number; body: any };

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * runWithTenant no exporta el getter del AsyncLocalStorage; interceptamos `run`
 * (sin reemplazar su implementación) para recuperar la instancia por el valor
 * exacto que le pasamos y leer `getStore()` desde dentro de la callback.
 */
function observeTenantContext(storeValue: string) {
  const runSpy = vi.spyOn(AsyncLocalStorage.prototype, "run");
  return () => {
    const index = runSpy.mock.calls.findIndex(([store]) => store === storeValue);
    const instance = runSpy.mock.instances[index] as AsyncLocalStorage<string> | undefined;
    return instance?.getStore();
  };
}

/** PGlite devuelve filas directamente; node-postgres las envuelve en { rows }. */
async function readBusinessSetting(exec: (statement: ReturnType<typeof sql>) => Promise<unknown>) {
  const result = await exec(sql`select current_setting('app.business_id', true)`);
  const rows = Array.isArray(result)
    ? result
    : ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
  return String(rows[0]?.current_setting ?? "");
}

// Mismo patrón que saas.test.ts, acotado a lo que necesita este flujo.
async function setupSaas() {
  const app = await createTestApp();
  const owner = await setUpOwner(app);
  return { app, owner };
}

async function register(app: TestApp) {
  const slug = "barberia-norte";
  const nombre = "Barbería Norte";
  const email = "ana@barberianorte.com.ar";
  const password = "password-segura-123";
  const apex = app.client();
  const res = await apex.post("/api/registro", {
    nombre,
    name: nombre,
    slug,
    email,
    password,
  });
  return { apex, res, slug };
}

async function businessIdOf(client: TestClient, slug: string) {
  const res = await client.get("/api/businesses");
  expect(res.status, `GET /api/businesses: ${JSON.stringify(res.body)}`).toBe(200);
  const rows: { id: string; slug: string }[] = res.body.businesses ?? [];
  const row = rows.find((item) => item.slug === slug);
  expect(row, `el negocio ${slug} debería ser visible para su administrador`).toBeTruthy();
  if (!row) throw new Error(`el negocio ${slug} no aparece en /api/businesses`);
  return String(row.id);
}

describe("runWithTenant — contexto de tenant por petición", () => {
  it("expone el valor dentro de la callback y normaliza null a cadena vacía", async () => {
    const current = observeTenantContext("tenant-a");

    const result = await runWithTenant("tenant-a", async () => {
      expect(current()).toBe("tenant-a");
      // El contexto debe sobrevivir a saltos asíncronos (await sobre el pool).
      await Promise.resolve();
      expect(current()).toBe("tenant-a");
      return "ok";
    });
    expect(result).toBe("ok");
    expect(current()).toBeUndefined();

    const empty = observeTenantContext("");
    await runWithTenant(null, async () => {
      expect(empty()).toBe("");
    });
    expect(empty()).toBeUndefined();
  });

  it("soporta anidamiento y restaura el valor externo al salir", async () => {
    const current = observeTenantContext("tenant-outer");

    await runWithTenant("tenant-outer", async () => {
      expect(current()).toBe("tenant-outer");
      await runWithTenant("tenant-inner", async () => {
        await Promise.resolve();
        expect(current()).toBe("tenant-inner");
      });
      expect(current()).toBe("tenant-outer");
    });
    expect(current()).toBeUndefined();
  });

  it("restaura el contexto anterior incluso si la callback lanza", async () => {
    const current = observeTenantContext("tenant-outer");

    await runWithTenant("tenant-outer", async () => {
      await expect(
        runWithTenant("tenant-boom", async () => {
          expect(current()).toBe("tenant-boom");
          throw new Error("fallo interno");
        }),
      ).rejects.toThrow("fallo interno");
      expect(current()).toBe("tenant-outer");
    });
    expect(current()).toBeUndefined();

    const root = observeTenantContext("tenant-raiz");
    await expect(
      runWithTenant("tenant-raiz", async () => {
        expect(root()).toBe("tenant-raiz");
        throw new Error("fallo raíz");
      }),
    ).rejects.toThrow("fallo raíz");
    expect(root()).toBeUndefined();
  });
});

describe("withBusiness — SET LOCAL app.business_id", () => {
  it("fija el tenant dentro de la transacción y vuelve a '' fuera", async () => {
    const { db, close } = await openEmbeddedPostgres();
    try {
      expect(await readBusinessSetting((s) => db.execute(s))).toBe("");

      await withBusiness(db, "negocio-a", async (tx) => {
        expect(await readBusinessSetting((s) => tx.execute(s))).toBe("negocio-a");
      });
      expect(await readBusinessSetting((s) => db.execute(s))).toBe("");

      await withBusiness(db, "negocio-b", async (tx) => {
        expect(await readBusinessSetting((s) => tx.execute(s))).toBe("negocio-b");
      });
      expect(await readBusinessSetting((s) => db.execute(s))).toBe("");
    } finally {
      await close();
    }
  });

  it("no filtra el setting cuando la transacción se revierte por un error", async () => {
    const { db, close } = await openEmbeddedPostgres();
    try {
      await expect(
        withBusiness(db, "negocio-c", async (tx) => {
          expect(await readBusinessSetting((s) => tx.execute(s))).toBe("negocio-c");
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      expect(await readBusinessSetting((s) => db.execute(s))).toBe("");
    } finally {
      await close();
    }
  });
});

describe("flujo de comercio con contexto de tenant (rutas /api/businesses/:id/*)", () => {
  it("registra un comercio y consulta subscription y images con el tenant fijado", async () => {
    const { app } = await setupSaas();
    const reg = await register(app);
    expect(reg.res.status, `POST /api/registro: ${JSON.stringify(reg.res.body)}`).toBe(201);

    const businessId = await businessIdOf(reg.apex, reg.slug);

    const sub: JsonResponse = await reg.apex.get(`/api/businesses/${businessId}/subscription`);
    expect(sub.status, `GET .../subscription: ${JSON.stringify(sub.body)}`).toBe(200);
    expect(sub.body.plan.codigo).toBe("trial");
    expect(sub.body.subscription.estado).toBe("trial");
    expect(sub.body.trialDaysLeft).toBeGreaterThan(0);
    expect(sub.body.trialDaysLeft).toBeLessThanOrEqual(14);

    const images: JsonResponse = await reg.apex.get(`/api/businesses/${businessId}/images`);
    expect(images.status, `GET .../images: ${JSON.stringify(images.body)}`).toBe(200);
    expect(images.body).toEqual({ logoUrl: null, coverUrl: null });

    // Subida de logo: escribe en business_images con el mismo contexto de tenant.
    const uploaded = await reg.apex.raw(
      "PUT",
      `/api/businesses/${businessId}/images/logo`,
      PNG,
      "image/png",
    );
    expect(uploaded.status).toBe(200);
    const afterUpload: JsonResponse = await reg.apex.get(`/api/businesses/${businessId}/images`);
    expect(
      afterUpload.status,
      `GET .../images tras subir: ${JSON.stringify(afterUpload.body)}`,
    ).toBe(200);
    expect(afterUpload.body.logoUrl).toMatch(
      new RegExp(`^/api/public/businesses/${reg.slug}/images/logo\\?v=\\d+$`),
    );
  });
});
