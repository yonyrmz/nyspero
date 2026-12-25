import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";

/** Who this host belongs to, as resolved by GET /api/host from the Host header. */
export type HostInfo = {
  slug: string | null;
  name: string | null;
  origin: string;
  isApex: boolean;
};

/** If /api/host can't be reached, behave like the apex instead of blocking the page. */
function fallbackHost(): HostInfo {
  return { slug: null, name: null, origin: window.location.origin, isApex: true };
}

export function useHost() {
  return useQuery({
    queryKey: ["host"],
    queryFn: async (): Promise<HostInfo> => {
      try {
        return await api<HostInfo>("/api/host");
      } catch {
        return fallbackHost();
      }
    },
    staleTime: 30_000,
    retry: false,
  });
}
