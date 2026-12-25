import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api.ts";

/** Cloudflare custom hostname states, after mapping Cloudflare's SSL status. */
export type DomainState = "pendiente_dns" | "verificando" | "activo" | "error" | "revocado";

/** One custom hostname of a business (row from GET /api/businesses/:id/domains). */
export type Domain = {
  id: string;
  businessId: string;
  hostname: string;
  esPrincipal: boolean;
  estado: DomainState;
  /** Real status reported by Cloudflare's Custom Hostnames SSL service, or null. */
  sslStatus: string | null;
  cfHostnameId: string | null;
  /** Full TXT line from Cloudflare's ownership_verification: `<name> TXT "<value>"`. */
  verificationRecord: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** CNAME that points the customer's hostname at the install's Cloudflare fallback. */
export type CnameRecord = {
  hostname: string;
  type: "CNAME";
  target: string;
};

export type DomainListResult = {
  domains: Domain[];
  /** CF_FALLBACK_HOSTNAME, when configured on the install. */
  cnameTarget: string | null;
};

export type DomainCreateResult = {
  domain: Domain;
  verificationRecord: string | null;
  cname: CnameRecord | null;
};

export type DomainResult = { domain: Domain };

/** Normalized error codes returned by the domains endpoints (plus the shared ones). */
export const DOMAIN_ERROR_CODES = [
  "cloudflare_not_configured",
  "cloudflare_unreachable",
  "cloudflare_invalid_response",
  "cloudflare_api_error",
  "invalid_hostname",
  "reserved_hostname",
  "domain_taken",
  "hostname_taken",
  "domain_revoked",
  "domain_not_created",
  "domain_not_active",
  "forbidden",
] as const;

/** DNS lines that can be copied only when they come from real API data. */
export type DnsInstructions = {
  cname: string | null;
  txt: string | null;
};

const base = (businessId: string) => `/api/businesses/${businessId}/domains`;

export function listDomains(businessId: string) {
  return api<DomainListResult>(base(businessId));
}

export function createDomain(businessId: string, hostname: string) {
  return api<DomainCreateResult>(base(businessId), {
    method: "POST",
    body: { hostname },
  });
}

export function verifyDomain(businessId: string, domainId: string) {
  return api<DomainResult>(`${base(businessId)}/${domainId}/verify`, { method: "POST" });
}

export function setPrincipalDomain(businessId: string, domainId: string) {
  return api<DomainResult>(`${base(businessId)}/${domainId}/principal`, { method: "POST" });
}

export function deleteDomain(businessId: string, domainId: string) {
  return api<void>(`${base(businessId)}/${domainId}`, { method: "DELETE" });
}

/** Copyable CNAME and TXT lines for a domain, using only values returned by the server. */
export function dnsInstructions(
  domain: Domain,
  cnameTarget: string | null,
  cname?: CnameRecord | null,
): DnsInstructions {
  const target = cname?.target ?? cnameTarget;
  const record = domain.verificationRecord?.trim();
  return {
    cname:
      target && cname?.hostname === domain.hostname
        ? `CNAME ${cname.hostname} -> ${target}`
        : cnameTarget
          ? `CNAME ${domain.hostname} -> ${cnameTarget}`
          : null,
    txt: record || null,
  };
}

const queryKey = (businessId: string) => ["businesses", businessId, "domains"] as const;

export function useDomains(businessId: string) {
  return useQuery({
    queryKey: queryKey(businessId),
    queryFn: () => listDomains(businessId),
    // DNS propagation and Cloudflare SSL issuance happen outside the browser.
    refetchInterval: (query) =>
      query.state.data?.domains.some(
        (domain) => domain.estado === "verificando" || domain.estado === "pendiente_dns",
      )
        ? 30_000
        : false,
  });
}

export function useDomainMutations(businessId: string) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKey(businessId) });
  const root = base(businessId);
  return {
    create: useMutation({
      mutationFn: (hostname: string) => createDomain(businessId, hostname),
      onSuccess: refresh,
    }),
    verify: useMutation({
      mutationFn: (domainId: string) => verifyDomain(businessId, domainId),
      onSuccess: refresh,
    }),
    setPrincipal: useMutation({
      mutationFn: (domainId: string) => setPrincipalDomain(businessId, domainId),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (domainId: string) => deleteDomain(businessId, domainId),
      onSuccess: refresh,
    }),
  };
}
