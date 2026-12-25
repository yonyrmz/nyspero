import type { Config } from "../config.ts";
import type { DomainState } from "../db/schema.ts";
import { apiError } from "./http.ts";

const DEFAULT_API_URL = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 15_000;

export type CloudflareTxtRecord = {
  type?: string;
  name?: string;
  value?: string;
};

export type CloudflareSsl = {
  status?: string;
  method?: string;
  type?: string;
  validation_records?: Array<CloudflareTxtRecord & { status?: string }> | null;
};

export type CloudflareCustomHostname = {
  id: string;
  hostname?: string;
  status?: string;
  verification_status?: string;
  ownership_verification?: CloudflareTxtRecord | null;
  ssl?: CloudflareSsl | null;
};

type Envelope<T> = {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: T;
};

/** Cloudflare SSL states that mean the certificate will not be issued without intervention. */
const SSL_FAILURE_STATES = new Set([
  "validation_failed",
  "validation_timed_out",
  "issuance_failed",
  "deployment_timed_out",
  "kicked_to_corner",
]);

/** The TXT line the customer has to publish, ready to copy. */
export function formatTxtRecord(record: CloudflareTxtRecord | null | undefined): string | null {
  if (!record?.name || !record.value) return null;
  return `${record.name} ${(record.type || "TXT").toUpperCase()} "${record.value}"`;
}

/** Maps Cloudflare's Custom Hostname state to our domain state. Only an issued SSL is active. */
export function stateFromCustomHostname(cf: CloudflareCustomHostname): {
  estado: DomainState;
  sslStatus: string | null;
  verificationRecord: string | null;
  active: boolean;
} {
  const sslStatus = cf.ssl?.status ?? null;
  const cfStatus = cf.status?.toLowerCase() ?? "";
  const active = sslStatus?.toLowerCase() === "active" && cfStatus !== "deleted";
  const failed =
    SSL_FAILURE_STATES.has(sslStatus?.toLowerCase() ?? "") ||
    cfStatus === "deleted" ||
    cfStatus === "failed";
  return {
    estado: active ? "activo" : failed ? "error" : "verificando",
    sslStatus,
    verificationRecord: formatTxtRecord(cf.ownership_verification),
    active,
  };
}

/**
 * Minimum Cloudflare Custom Hostnames client. Reads credentials from Config on every call so
 * a missing token or zone id is a clear 503 instead of a fake success.
 */
export function createCloudflare(config: Config) {
  const request = async <T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
    allowNotFound = false,
  ): Promise<T | null> => {
    const token = config.cloudflareApiToken?.trim();
    const zoneId = config.cloudflareZoneId?.trim();
    if (!token || !zoneId) throw apiError(503, "cloudflare_not_configured");

    const base = (config.cloudflareApiUrl || DEFAULT_API_URL).replace(/\/+$/, "");
    let res: Response;
    try {
      res = await fetch(`${base}/zones/${encodeURIComponent(zoneId)}/custom_hostnames${path}`, {
        method,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      console.error("Cloudflare API unreachable", error);
      throw apiError(502, "cloudflare_unreachable");
    }

    if (allowNotFound && res.status === 404) return null;

    let json: Envelope<T>;
    try {
      json = (await res.json()) as Envelope<T>;
    } catch {
      throw apiError(502, "cloudflare_invalid_response");
    }
    if (!res.ok || json.success !== true) {
      console.error("Cloudflare API error", res.status, json.errors);
      throw apiError(502, "cloudflare_api_error");
    }
    return (json.result ?? null) as T | null;
  };

  return {
    async createCustomHostname(hostname: string): Promise<CloudflareCustomHostname> {
      const result = await request<CloudflareCustomHostname>("POST", "", {
        hostname,
        ssl: { method: "txt", type: "dv" },
      });
      if (!result?.id) throw apiError(502, "cloudflare_invalid_response");
      return result;
    },

    getCustomHostname(id: string): Promise<CloudflareCustomHostname | null> {
      return request<CloudflareCustomHostname>(
        "GET",
        `/${encodeURIComponent(id)}`,
        undefined,
        true,
      );
    },

    deleteCustomHostname(id: string): Promise<boolean> {
      return request<unknown>("DELETE", `/${encodeURIComponent(id)}`, undefined, true).then(
        () => true,
      );
    },
  };
}

export type Cloudflare = ReturnType<typeof createCloudflare>;
