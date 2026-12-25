import type { Config } from "../config.ts";

/**
 * Public origin where a business's pages are served, used for links in emails, templates,
 * invitations and notifications. Request-driven code passes `requestOrigin` from the Host
 * middleware (subdomain or verified custom domain); background jobs and cron fall back to
 * `https://{slug}.APP_DOMAIN` in production or `APP_URL` in development.
 */
export function businessOrigin(
  config: Config,
  business: { slug: string },
  requestOrigin?: string | null,
): string {
  if (requestOrigin) return requestOrigin.replace(/\/+$/, "");
  if (!config.isProduction) return config.appUrl;
  return `https://${business.slug}.${config.appDomain}`;
}

/**
 * Origin of an incoming Request when Better Auth or another handler only receives the
 * raw Request. Uses the Host header (and forwarded proto behind a trusted proxy) or the
 * request's URL, falling back to APP_URL for background work.
 */
export function originFromRequest(request: Request | undefined, config: Config): string {
  if (!request) return config.appUrl;
  const host = request.headers.get("host");
  if (host) {
    const proto = config.trustProxy ? request.headers.get("x-forwarded-proto") : null;
    return `${proto === "http" || proto === "https" ? proto : "https"}://${host.split(",")[0]?.trim() ?? host}`;
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return config.appUrl;
  }
}
