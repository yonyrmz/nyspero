import { isIP } from "node:net";
import { checkSlug } from "@nyspero/core";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Business, businesses, domains } from "../db/schema.ts";
import { apiError } from "./http.ts";

export type HostContext = {
  hostBusiness: Business | null;
  requestOrigin: string;
  host: string;
};

/** Optional runtime context so local development keeps its configured scheme and port. */
export type TenantLookupOptions = { appUrl?: string; isProduction?: boolean };

const CACHE_TTL_MS = 30_000;
type CacheEntry = { business: Business | null; expiresAt: number };
/** Per database: tests and isolated installs never share a tenant cache. */
const caches = new WeakMap<Db, Map<string, CacheEntry>>();
const allCaches = new Set<Map<string, CacheEntry>>();

function cacheFor(db: Db) {
  let map = caches.get(db);
  if (!map) {
    map = new Map();
    caches.set(db, map);
    allCaches.add(map);
  }
  return map;
}

/** Call when a business is activated/suspended or a domain's state changes. */
export function invalidateTenantCache(db?: Db, host?: string) {
  const normalized = host ? normalizeHost(host) : null;
  const maps = db ? [cacheFor(db)] : [...allCaches];
  for (const map of maps) {
    if (!normalized) {
      map.clear();
      continue;
    }
    for (const key of map.keys()) {
      if (key.endsWith(`|${normalized}`)) map.delete(key);
    }
  }
}

/**
 * Lowercases the host, drops the port and a trailing dot, and rejects IPs and malformed
 * names. `localhost` and `*.localhost` stay valid for local development and tests.
 */
export function normalizeHost(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null;
  let host = raw.trim().toLowerCase();
  if (!host || host.length > 255 || host.startsWith("[")) return null;
  const colon = host.indexOf(":");
  if (colon !== -1) {
    // A second colon means an unbracketed IPv6 address.
    if (host.indexOf(":", colon + 1) !== -1) return null;
    host = host.slice(0, colon);
  }
  host = host.replace(/\.+$/, "");
  if (!host || host.length > 253 || isIP(host) !== 0) return null;
  if (host === "localhost" || host.endsWith(".localhost")) return host;
  const labels = host.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1) ?? "")) return null;
  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ? host
    : null;
}

function configuredHost(appUrl?: string) {
  if (!appUrl) return null;
  try {
    return normalizeHost(new URL(appUrl).host);
  } catch {
    return null;
  }
}

function isApexHost(host: string, appDomain: string, options: TenantLookupOptions) {
  if (host === appDomain || host === `www.${appDomain}`) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  return configuredHost(options.appUrl) === host;
}

function requestOriginFor(host: string, options: TenantLookupOptions) {
  const local = configuredHost(options.appUrl);
  if (options.appUrl && (local === host || host.endsWith(".localhost"))) {
    try {
      return new URL(options.appUrl).origin;
    } catch {
      // Fall through to the canonical https origin.
    }
  }
  return `https://${host}`;
}

/**
 * Resolves the tenant behind an incoming Host before any route runs.
 *
 * - Apex and www (and the local dev host) -> no tenant, /{slug} compatibility.
 * - {slug}.APP_DOMAIN -> active business with that slug.
 * - Any other hostname -> active domain with estado = 'activo' pointing to an active business.
 * - Anything else -> 404, so an unknown or suspended tenant leaks nothing.
 */
export async function resolveTenantByHost(
  db: Db,
  rawHost: string,
  appDomain: string,
  options: TenantLookupOptions = {},
): Promise<HostContext> {
  const host = normalizeHost(rawHost);
  if (!host) throw apiError(404, "not_found");
  const baseDomain = normalizeHost(appDomain) ?? "nyspero.com.ar";
  const requestOrigin = requestOriginFor(host, options);

  if (isApexHost(host, baseDomain, options)) {
    return { hostBusiness: null, requestOrigin, host };
  }

  const key = `${baseDomain}|${host}`;
  const map = cacheFor(db);
  const cached = map.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    if (!cached.business) throw apiError(404, "not_found");
    return { hostBusiness: cached.business, requestOrigin, host };
  }

  let business: Business | null = null;
  if (host.endsWith(`.${baseDomain}`)) {
    const slug = host.slice(0, -(baseDomain.length + 1));
    if (checkSlug(slug) !== null) {
      map.set(key, { business: null, expiresAt: Date.now() + CACHE_TTL_MS });
      throw apiError(404, "not_found");
    }
    const [row] = await db
      .select()
      .from(businesses)
      .where(and(eq(businesses.slug, slug), eq(businesses.activa, true)));
    business = row ?? null;
  } else {
    const [row] = await db
      .select({ business: businesses })
      .from(domains)
      .innerJoin(businesses, eq(businesses.id, domains.businessId))
      .where(
        and(eq(domains.hostname, host), eq(domains.estado, "activo"), eq(businesses.activa, true)),
      );
    business = row?.business ?? null;
  }

  map.set(key, { business, expiresAt: Date.now() + CACHE_TTL_MS });
  if (!business) throw apiError(404, "not_found");
  return { hostBusiness: business, requestOrigin, host };
}
