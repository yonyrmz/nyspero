import { and, asc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { businesses, domains } from "../db/schema.ts";
import {
  type CloudflareCustomHostname,
  createCloudflare,
  stateFromCustomHostname,
} from "../lib/cloudflare.ts";
import { apiError, type BusinessEnv, type Deps, parseBody } from "../lib/http.ts";
import { withBusiness } from "../lib/rls.ts";
import { invalidateTenantCache, normalizeHost } from "../lib/tenant.ts";

/** Hosts that belong to the install itself and can never be a customer's custom domain. */
function isReservedHost(host: string, config: Config): boolean {
  const appDomain = normalizeHost(config.appDomain);
  let appHost: string | null = null;
  try {
    appHost = normalizeHost(new URL(config.appUrl).host);
  } catch {
    // No usable APP_URL host.
  }
  const reserved = [appDomain, appHost, normalizeHost(config.cfFallbackHostname), "localhost"];
  if (reserved.includes(host)) return true;
  // {slug}.APP_DOMAIN also ends with APP_DOMAIN, so it is rejected here too.
  if (appDomain && host.endsWith(`.${appDomain}`)) return true;
  return host.endsWith(".localhost");
}

async function findDomain(c: Context<BusinessEnv>, db: Db) {
  const [domain] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, c.req.param("domainId") ?? ""),
        eq(domains.businessId, c.get("business").id),
      ),
    );
  if (!domain) throw apiError(404, "domain_not_found");
  return domain;
}

function cloudflareFailure(error: unknown): never {
  if (error instanceof HTTPException) throw error;
  console.error("Cloudflare custom hostname operation failed", error);
  throw apiError(502, "cloudflare_api_error");
}

/** Custom domains of one business, in Cloudflare for SaaS behind the tunnel. */
export function domainRoutes({ db, auth, config }: Deps) {
  const cloudflare = createCloudflare(config);

  return new Hono<BusinessEnv>()
    .get("/", async (c) => {
      const rows = await db
        .select()
        .from(domains)
        .where(eq(domains.businessId, c.get("business").id))
        .orderBy(asc(domains.createdAt));
      return c.json({ domains: rows, cnameTarget: config.cfFallbackHostname });
    })

    .post("/", async (c) => {
      if (c.get("access").role === "professional") throw apiError(403, "forbidden");
      const input = await parseBody(c, z.object({ hostname: z.string() }));
      const hostname = normalizeHost(input.hostname);
      if (!hostname) throw apiError(400, "invalid_hostname", { hostname: "invalid" });
      if (isReservedHost(hostname, config)) {
        throw apiError(400, "reserved_hostname", { hostname: "reserved" });
      }
      const businessId = c.get("business").id;
      // Bajo RLS, esta transacción fija app.business_id antes de leer o escribir dominios.
      await withBusiness(db, businessId, async (tx) => {
        const [existing] = await tx
          .select({ id: domains.id })
          .from(domains)
          .where(eq(domains.hostname, hostname));
        if (existing) throw apiError(409, "domain_taken", { hostname: "taken" });
        // {slug}.APP_DOMAIN was already rejected as reserved; also reject a hostname that is
        // literally a business slug so no tenant name can be claimed as a custom domain.
        const [slugMatch] = await tx
          .select({ id: businesses.id })
          .from(businesses)
          .where(eq(businesses.slug, hostname));
        if (slugMatch) throw apiError(409, "hostname_taken", { hostname: "taken" });
      });

      let cf: CloudflareCustomHostname;
      try {
        cf = await cloudflare.createCustomHostname(hostname);
      } catch (error) {
        cloudflareFailure(error);
      }

      const state = stateFromCustomHostname(cf);
      const [domain] = await withBusiness(db, businessId, async (tx) =>
        tx
          .insert(domains)
          .values({
            businessId,
            hostname,
            estado: "verificando",
            sslStatus: state.sslStatus,
            cfHostnameId: cf.id,
            verificationRecord: state.verificationRecord,
          })
          .returning(),
      );
      invalidateTenantCache(db, hostname);
      return c.json(
        {
          domain,
          verificationRecord: state.verificationRecord,
          cname: config.cfFallbackHostname
            ? { hostname, type: "CNAME", target: config.cfFallbackHostname }
            : null,
        },
        201,
      );
    })

    .post("/:domainId/verify", async (c) => {
      if (c.get("access").role === "professional") throw apiError(403, "forbidden");
      const domain = await findDomain(c, db);
      if (domain.estado === "revocado") throw apiError(409, "domain_revoked");
      if (!domain.cfHostnameId) throw apiError(409, "domain_not_created");

      let cf: CloudflareCustomHostname | null;
      try {
        cf = await cloudflare.getCustomHostname(domain.cfHostnameId);
      } catch (error) {
        cloudflareFailure(error);
      }
      const state = cf ? stateFromCustomHostname(cf) : null;
      const nextEstado = state?.estado ?? "revocado";
      const [updated] = await db
        .update(domains)
        .set({
          estado: nextEstado,
          sslStatus: state?.sslStatus ?? null,
          verificationRecord: state?.verificationRecord ?? domain.verificationRecord,
          ...(nextEstado === "activo" ? { verifiedAt: new Date() } : {}),
        })
        .where(and(eq(domains.id, domain.id), eq(domains.businessId, c.get("business").id)))
        .returning();
      invalidateTenantCache(db, domain.hostname);
      if (nextEstado !== domain.estado || nextEstado === "activo") {
        auth.invalidateTrustedOrigins();
      }
      return c.json({ domain: updated });
    })

    .post("/:domainId/principal", async (c) => {
      if (c.get("access").role === "professional") throw apiError(403, "forbidden");
      const domain = await findDomain(c, db);
      if (domain.estado !== "activo") throw apiError(409, "domain_not_active");
      const businessId = c.get("business").id;
      const updated = await db.transaction(async (tx) => {
        await tx
          .update(domains)
          .set({ esPrincipal: false })
          .where(eq(domains.businessId, businessId));
        const [row] = await tx
          .update(domains)
          .set({ esPrincipal: true })
          .where(and(eq(domains.id, domain.id), eq(domains.businessId, businessId)))
          .returning();
        return row;
      });
      invalidateTenantCache(db, domain.hostname);
      auth.invalidateTrustedOrigins();
      return c.json({ domain: updated });
    })

    .delete("/:domainId", async (c) => {
      if (c.get("access").role === "professional") throw apiError(403, "forbidden");
      const domain = await findDomain(c, db);
      if (domain.cfHostnameId) {
        try {
          await cloudflare.deleteCustomHostname(domain.cfHostnameId);
        } catch (error) {
          cloudflareFailure(error);
        }
      }
      await db
        .delete(domains)
        .where(and(eq(domains.id, domain.id), eq(domains.businessId, c.get("business").id)));
      invalidateTenantCache(db, domain.hostname);
      auth.invalidateTrustedOrigins();
      return c.body(null, 204);
    });
}
