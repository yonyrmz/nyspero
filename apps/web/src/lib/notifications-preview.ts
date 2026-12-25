import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api.ts";

export type NotificationsPreview = {
  waMeUrl: string | null;
  waMeText?: string | null;
  origin?: string;
  emailConfigured: boolean;
  emailProvider?: string | null;
  googleEnabled: boolean;
};

const key = (businessId: string) => ["businesses", businessId, "notifications-preview"] as const;

/** Datos reales de los canales del comercio, con el host activo del tenant. */
export function useNotificationsPreview(businessId: string) {
  return useQuery({
    queryKey: key(businessId),
    queryFn: () => api<NotificationsPreview>(`/api/businesses/${businessId}/notifications/preview`),
  });
}

/** Envía un correo de prueba solo si hay proveedor configurado; si no, 503 email_not_configured. */
export function useSendTestEmail(businessId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<{ ok: boolean; error?: string | null; status?: number | null; to?: string }>(
        `/api/businesses/${businessId}/notifications/preview`,
        { method: "POST", body: {} },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(businessId) }),
  });
}
