import type { Config } from "../config.ts";

/**
 * Public origin where a business's pages are served, used for links in emails, templates,
 * invitations and notifications. On a single-domain install (development and tests) everything
 * comes from APP_URL; in production each commerce lives at https://{slug}.APP_DOMAIN (or its
 * own verified hostname once custom domains are attached).
 */
export function businessOrigin(config: Config, business: { slug: string }): string {
  if (!config.isProduction) return config.appUrl;
  return `https://${business.slug}.${config.appDomain}`;
}
