import { and, eq, ne } from "drizzle-orm";
import type { Config } from "../config.ts";
import { type Db, runWithTenant } from "../db/client.ts";
import { businesses, domains } from "../db/schema.ts";
import {
  type CloudflareCustomHostname,
  createCloudflare,
  stateFromCustomHostname,
} from "../lib/cloudflare.ts";
import { apiError } from "../lib/http.ts";
import { invalidateTenantCache } from "../lib/tenant.ts";

export type ReconcileSummary = {
  checked: number;
  updated: number;
  activated: number;
  revoked: number;
  errors: number;
};

/**
 * Refreshes every pending/error custom domain against Cloudflare and syncs the tenant and
 * trusted-origin caches. Dokploy calls POST /api/jobs/reconcile every 15 min; there is no cron.
 */
export async function reconcileDomains(
  db: Db,
  config: Config,
  onTrustedOriginsChange?: () => void,
): Promise<ReconcileSummary> {
  if (!config.cloudflareApiToken?.trim() || !config.cloudflareZoneId?.trim()) {
    throw apiError(503, "cloudflare_not_configured");
  }
  const cloudflare = createCloudflare(config);

  const summary: ReconcileSummary = {
    checked: 0,
    updated: 0,
    activated: 0,
    revoked: 0,
    errors: 0,
  };

  // El job corre sin Host; `businesses` no tiene RLS y permite enumerar los tenants
  // antes de fijar app.business_id para leer y actualizar `domains`.
  const ids = (await db.select({ id: businesses.id }).from(businesses)).map((row) => row.id);
  for (const businessId of ids) {
    await runWithTenant(businessId, async () => {
      const pending = await db
        .select()
        .from(domains)
        .where(and(ne(domains.estado, "activo"), ne(domains.estado, "revocado")));

      for (const domain of pending) {
        await runWithTenant(domain.businessId, async () => {
          if (!domain.cfHostnameId) {
            summary.errors += 1;
            return;
          }
          summary.checked += 1;
          let cf: CloudflareCustomHostname | null;
          try {
            cf = await cloudflare.getCustomHostname(domain.cfHostnameId);
          } catch (error) {
            console.error("No se pudo reconciliar el dominio", domain.hostname, error);
            summary.errors += 1;
            return;
          }

          const state = cf ? stateFromCustomHostname(cf) : null;
          const nextEstado = state?.estado ?? "revocado";
          const nextSsl = state?.sslStatus ?? null;
          const nextRecord = state?.verificationRecord ?? domain.verificationRecord;
          if (!cf) summary.revoked += 1;
          if (state?.active) summary.activated += 1;

          if (
            nextEstado !== domain.estado ||
            nextSsl !== domain.sslStatus ||
            nextRecord !== domain.verificationRecord
          ) {
            await db
              .update(domains)
              .set({
                estado: nextEstado,
                sslStatus: nextSsl,
                verificationRecord: nextRecord,
                ...(nextEstado === "activo" && domain.estado !== "activo"
                  ? { verifiedAt: new Date() }
                  : {}),
              })
              .where(eq(domains.id, domain.id));
            summary.updated += 1;
            invalidateTenantCache(db, domain.hostname);
            if (nextEstado === "activo" || domain.estado === "activo" || !cf) {
              onTrustedOriginsChange?.();
            }
          }
        });
      }
    });
  }
  return summary;
}
