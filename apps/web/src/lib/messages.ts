import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import type {
  MessageCampaign,
  MessageCreateInput,
  MessageDelivery,
  MessageRecipient,
  MessageSegment,
} from "./api.ts";
import { api } from "./api.ts";

/** Placeholders the server renders for each recipient. */
export const MESSAGE_VARIABLES = [
  "nombre",
  "apellido",
  "fecha",
  "hora",
  "servicio",
  "codigo",
  "negocio",
] as const;

export type MessageVariable = (typeof MESSAGE_VARIABLES)[number];

/** Inserts `{{name}}` at the caret, keeping the tokens separated by a space when needed. */
export function insertVariable(
  text: string,
  variable: MessageVariable,
  start: number,
  end: number,
): { text: string; caret: number } {
  const token = `{{${variable}}}`;
  const before = text.slice(0, start);
  const after = text.slice(end);
  const needsSpaceBefore = before.length > 0 && !/[\s,;:.\-¡¿(]/.test(before);
  const needsSpaceAfter = after.length > 0 && !/^[\s,;:.\-!?)]/.test(after);
  const inserted = `${needsSpaceBefore ? " " : ""}${token}${needsSpaceAfter ? " " : ""}`;
  return {
    text: `${before}${inserted}${after}`,
    caret: start + inserted.length,
  };
}

/** Values used to render a template for one recipient (or sample values for the preview). */
export function messageValues(
  recipient: MessageRecipient | null,
  businessName: string,
  locale = "es",
): Record<MessageVariable, string> {
  const appointment = recipient?.lastAppointment ?? null;
  const date = appointment?.date
    ? new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-AR", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${appointment.date}T12:00:00Z`))
    : "—";
  return {
    nombre: recipient?.name || "Nombre",
    apellido: recipient?.lastName || "Apellido",
    fecha: date,
    hora: appointment?.time || "—",
    servicio: appointment?.serviceName || "Servicio",
    codigo: appointment?.code || "ABC123",
    negocio: businessName,
  };
}

/** Replaces every `{{variable}}` in the template, leaving unknown tokens untouched. */
export function renderMessage(template: string, values: Record<MessageVariable, string>): string {
  return template.replaceAll(/\{\{([a-z]+)\}\}/g, (match, name: string) =>
    name in values ? values[name as MessageVariable] : match,
  );
}

/** Only real WhatsApp links are safe to open from a delivery row. */
export function safeWhatsappUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "wa.me" ||
        parsed.hostname === "api.whatsapp.com" ||
        parsed.hostname === "web.whatsapp.com")
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/** Short date and time in the panel's language. */
export function formatMessageDate(value: string | null | undefined, locale = "es"): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "es-AR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Human-readable summary of a campaign's segment, for the history table. */
export function formatSegmentSummary(
  segment: MessageSegment,
  serviceNames: Record<string, string>,
  t: TFunction,
): string {
  const parts: string[] = [];
  const service = segment.serviceId ? serviceNames[segment.serviceId] : undefined;
  parts.push(service ?? t("messages.segmentAllServices"));
  if (segment.from) parts.push(t("messages.segmentFrom", { date: segment.from }));
  if (segment.to) parts.push(t("messages.segmentTo", { date: segment.to }));
  if (segment.status) parts.push(t(`messages.statuses.${segment.status}`));
  return parts.join(" · ");
}

/** Endpoints and query keys for a business's customer campaigns. */
export function messageKeys(businessId: string) {
  const base = `/api/businesses/${businessId}/messages`;
  return {
    base,
    campaigns: ["businesses", businessId, "messages", "campaigns"],
    deliveries: (campaignId: string) => [
      "businesses",
      businessId,
      "messages",
      "deliveries",
      campaignId,
    ],
  };
}

export type MessagePreview = {
  recipients: MessageRecipient[];
  total: number;
};

export function useMessageCampaigns(businessId: string) {
  const { base } = messageKeys(businessId);
  return useQuery({
    queryKey: messageKeys(businessId).campaigns,
    queryFn: async () => {
      const data = await api<{ campaigns?: MessageCampaign[] } | MessageCampaign[]>(base);
      return Array.isArray(data) ? data : (data.campaigns ?? []);
    },
  });
}

export function useMessageDeliveries(businessId: string, campaignId: string | null) {
  const { base } = messageKeys(businessId);
  return useQuery({
    queryKey: messageKeys(businessId).deliveries(campaignId ?? ""),
    enabled: campaignId !== null,
    queryFn: async () => {
      const data = await api<{ deliveries?: MessageDelivery[] } | MessageDelivery[]>(
        `${base}/${campaignId}/deliveries`,
      );
      return Array.isArray(data) ? data : (data.deliveries ?? []);
    },
  });
}

/** Recipients matching a segment, computed by the server before creating a campaign. */
export function useMessagePreview(businessId: string) {
  const { base } = messageKeys(businessId);
  return useMutation({
    mutationFn: async (segment: MessageSegment): Promise<MessagePreview> => {
      const data = await api<
        { recipients?: MessageRecipient[]; total?: number; count?: number } | MessageRecipient[]
      >(`${base}/preview`, { method: "POST", body: { segment } });
      const recipients = Array.isArray(data) ? data : (data.recipients ?? []);
      const total = Array.isArray(data)
        ? data.length
        : (data.total ?? data.count ?? recipients.length);
      return { recipients, total };
    },
  });
}

export function useMessageMutations(businessId: string) {
  const { base, campaigns } = messageKeys(businessId);
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: campaigns });
  return {
    create: useMutation({
      mutationFn: (input: MessageCreateInput) =>
        api<{ campaign?: MessageCampaign }>(base, { method: "POST", body: input }),
      onSuccess: invalidate,
    }),
    cancel: useMutation({
      mutationFn: (campaignId: string) =>
        api(`${base}/${campaignId}/cancel`, { method: "POST", body: {} }),
      onSuccess: invalidate,
    }),
    optOut: useMutation({
      mutationFn: ({ customerId, optOut }: { customerId: string; optOut: boolean }) =>
        api(`${base}/opt-out`, { method: "POST", body: { customerId, optOut } }),
    }),
  };
}
