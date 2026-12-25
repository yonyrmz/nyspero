import { eq } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { businesses, domains } from "../db/schema.ts";
import { invalidateTenantCache, normalizeHost } from "./tenant.ts";

export type TrustedOrigins = {
  /** Strict DB-backed check used by Better Auth and the cookie CSRF middleware. */
  isTrustedOrigin: (origin: string | null | undefined) => Promise<boolean>;
  /** Async trustedOrigins callback for Better Auth, built from active tenants. */
  trustedOrigins: (request?: Request) => Promise<string[]>;
  /** Host patterns for Better Auth's dynamic baseURL. */
  allowedHosts: () => string[];
  invalidate: () => void;
};

const CACHE_TTL_MS = 30_000;

/**
 * Origins trusted for this install come from its config plus active businesses and active
 * domains in the database. An Origin sent by a client is never trusted on its own.
 */
export function createTrustedOrigins({ db, config }: { db: Db; config: Config }): TrustedOrigins {
  let origins = new Set<string>();
  let expiresAt = 0;

  const load = async () => {
    if (expiresAt > Date.now()) return;
    const next = new Set<string>(config.trustedOrigins);
    next.add(`https://${config.appDomain}`);
    next.add(`https://www.${config.appDomain}`);
    try {
      next.add(new URL(config.appUrl).origin);
    } catch {
      // Keep the static trustedOrigins from config.
    }
    const activeBusinesses = await db
      .select({ slug: businesses.slug })
      .from(businesses)
      .where(eq(businesses.activa, true));
    for (const business of activeBusinesses) {
      next.add(`https://${business.slug}.${config.appDomain}`);
    }
    const activeDomains = await db
      .select({ hostname: domains.hostname })
      .from(domains)
      .where(eq(domains.estado, "activo"));
    for (const domain of activeDomains) {
      next.add(`https://${domain.hostname}`);
    }
    origins = next;
    expiresAt = Date.now() + CACHE_TTL_MS;
  };

  const normalizeOrigin = (value: string) => {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
        return null;
      }
      return url.origin;
    } catch {
      return null;
    }
  };

  const isTrustedOrigin = async (origin: string | null | undefined) => {
    const normalized = origin ? normalizeOrigin(origin) : null;
    if (!normalized) return false;
    await load();
    return origins.has(normalized);
  };

  const allowedHosts = () => {
    const hosts = [
      config.appDomain,
      `www.${config.appDomain}`,
      `*.${config.appDomain}`,
      "localhost:*",
    ];
    try {
      const hostname = normalizeHost(new URL(config.appUrl).host);
      if (hostname) hosts.push(hostname);
    } catch {
      // No usable APP_URL host.
    }
    return [...new Set(hosts)];
  };

  return {
    isTrustedOrigin,
    trustedOrigins: async () => {
      await load();
      return [...origins];
    },
    allowedHosts,
    invalidate: () => {
      expiresAt = 0;
      invalidateTenantCache(db);
    },
  };
}
