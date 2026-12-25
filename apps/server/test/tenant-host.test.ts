import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { businesses, domains } from "../src/db/schema.ts";
import { createBusiness, createTestApp, setUpOwner } from "./helpers.ts";

/**
 * TestClient.get/post accept extra headers, so the Host is sent explicitly there.
 * This matches how a request reaches the server behind the tunnel: Host selects the tenant.
 */
const headersFor = (host: string) => ({ host, origin: `https://${host}` });

describe("resolución de tenant por Host", () => {
  it("/api/host en apex devuelve isApex true y slug null", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    await createBusiness(owner);

    // El cliente de tests usa http://localhost:3000: el apex de desarrollo.
    const local = await owner.get("/api/host");
    expect(local.status).toBe(200);
    expect(local.body).toMatchObject({ isApex: true, slug: null });
    expect(local.body.origin).toMatch(/^https?:\/\//);

    // El apex público y www también son apex, aunque existan comercios activos.
    for (const host of ["nyspero.com.ar", "www.nyspero.com.ar"]) {
      const res = await owner.get("/api/host", headersFor(host));
      expect(res.status, host).toBe(200);
      expect(res.body).toMatchObject({ isApex: true, slug: null });
      expect(res.body.origin).toMatch(/^https?:\/\//);
    }
  });

  it("resuelve el subdominio de un comercio activo y devuelve su slug y origin", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const business = await createBusiness(owner);
    const host = `${business.slug}.nyspero.com.ar`;

    const res = await owner.get("/api/host", headersFor(host));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      isApex: false,
      slug: business.slug,
      origin: `https://${host}`,
    });

    // El host se normaliza: mayúsculas y puerto no cambian el resultado.
    const noisy = await owner.get("/api/host", headersFor(`${host.toUpperCase()}:443`));
    expect(noisy.status).toBe(200);
    expect(noisy.body).toMatchObject({
      slug: business.slug,
      origin: `https://${host}`,
    });
  });

  it("da 404 para un host inexistente o inválido", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    await createBusiness(owner);

    for (const host of ["no-existe.nyspero.com.ar", "203.0.113.10", "fte-barber.otro.com.ar"]) {
      const res = await owner.get("/api/host", headersFor(host));
      expect(res.status, host).toBe(404);
      expect(res.body.error?.code).toBe("not_found");
    }
  });

  it("da 404 cuando el comercio del subdominio está inactivo", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const closed = await createBusiness(owner, { name: "Comercio cerrado", slug: "cerrado" });
    // Se deactiva antes del primer request a ese host para no depender de la caché.
    await app.db.update(businesses).set({ activa: false }).where(eq(businesses.id, closed.id));

    const res = await owner.get("/api/host", headersFor("cerrado.nyspero.com.ar"));
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe("not_found");
  });

  it("resuelve un dominio propio con estado activo al comercio correcto", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const business = await createBusiness(owner);
    await app.db.insert(domains).values({
      businessId: business.id,
      hostname: "turnos.barberia.test",
      esPrincipal: false,
      estado: "activo",
    });

    const res = await owner.get("/api/host", headersFor("turnos.barberia.test"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      isApex: false,
      slug: business.slug,
      origin: "https://turnos.barberia.test",
    });

    // La API pública del comercio también responde bajo el dominio propio.
    const page = await owner.get(
      "/api/public/businesses/fte-barber",
      headersFor("turnos.barberia.test"),
    );
    expect(page.status).toBe(200);
    expect(page.body.business.name).toBe(business.name);
  });

  it("da 404 para un dominio propio pendiente de DNS", async () => {
    const app = await createTestApp();
    const owner = await setUpOwner(app);
    const business = await createBusiness(owner);
    await app.db.insert(domains).values({
      businessId: business.id,
      hostname: "dns.barberia.test",
      esPrincipal: false,
      estado: "pendiente_dns",
    });

    const res = await owner.get("/api/host", headersFor("dns.barberia.test"));
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe("not_found");
  });
});
