import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import type {
  BusinessWhatsappOverview,
  MessageCampaign,
  MessageCreateInput,
  MessageDelivery,
  MessageReason,
  MessageRecipient,
  MessageSegment,
  WhatsappBusinessConnectionInput,
  WhatsappConnection,
  WhatsappTemplate,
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

/** Motivos de una campaña, para sugerir un texto base y guardar el contexto. */
export const MESSAGE_REASONS: readonly MessageReason[] = ["special_service", "vacations", "other"];

/** Textos iniciales sugeridos por motivo; el dueño puede editarlos libremente. */
export function reasonDefaultMessage(reason: MessageReason, serviceName?: string): string {
  switch (reason) {
    case "special_service":
      return serviceName
        ? "Hola {{nombre}}, este mes{{servicio}} tiene días especiales con equipos preparados en {{negocio}}. Consultá disponibilidad y reservá tu turno."
        : "Hola {{nombre}}, en {{negocio}} tenemos un servicio especial con equipos preparados para tu {{servicio}}. Consultá disponibilidad y reservá tu turno.";
    case "vacations":
      return "Hola {{nombre}}, te avisamos que {{negocio}} estará cerrado por vacaciones. Retomamos los turnos pronto: podés reservar online cuando vuelvan las fechas disponibles.";
    default:
      return "Hola {{nombre}}, te escribimos de {{negocio}} para contarte una novedad sobre tus turnos.";
  }
}

/** Normaliza la respuesta del endpoint de WhatsApp por negocio. */
export function normalizeBusinessWhatsapp(
  data: BusinessWhatsappOverview | WhatsappConnection | null | undefined,
): BusinessWhatsappOverview {
  if (!data) return { active: null, connection: null };
  if ("connection" in data || "active" in data) {
    return data as BusinessWhatsappOverview;
  }
  const connection = data as WhatsappConnection;
  return {
    active: connection.status === "connected" ? "own" : null,
    connection,
  };
}

/** Sólo una conexión verificada por Meta habilita el envío por WhatsApp API. */
export function isWhatsappCloudConnected(
  overview: BusinessWhatsappOverview | null | undefined,
): boolean {
  return overview?.connection?.status === "connected";
}

export type BusinessWhatsappTemplates = {
  source?: string | null;
  templates: WhatsappTemplate[];
  error?: string | null;
};

export function normalizeWhatsappTemplates(
  data: BusinessWhatsappTemplates | WhatsappTemplate[] | null | undefined,
): BusinessWhatsappTemplates {
  if (!data) return { templates: [] };
  if (Array.isArray(data)) return { templates: data };
  return { ...data, templates: data.templates ?? [] };
}

/** Plantillas que Meta ya aprobó y que se pueden usar en campañas. */
export function usableWhatsappTemplates(templates: WhatsappTemplate[]): WhatsappTemplate[] {
  return templates.filter((item) => item.usable && item.status.toUpperCase() === "APPROVED");
}

/** Clave única de una plantilla (nombre + idioma). */
export function whatsappTemplateKey(template: Pick<WhatsappTemplate, "name" | "language">): string {
  return `${template.name}:${template.language}`;
}

/** El backend exige al menos un filtro; "todos los clientes con turno" usa un desde amplio. */
export function segmentForCreate(segment: MessageSegment): MessageSegment {
  const hasFilter = Boolean(segment.serviceId || segment.from || segment.to || segment.status);
  return hasFilter ? segment : { ...segment, from: "2000-01-01" };
}

/** Arma un enlace wa.me para abrir un chat concreto con el texto ya redactado. */
export function waMeLink(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  return safeWhatsappUrl(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`);
}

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
  timeZone?: string,
): Record<MessageVariable, string> {
  const appointment = recipient?.lastAppointment ?? null;
  const start = appointment?.startsAt ? new Date(appointment.startsAt) : null;
  const hasStart = Boolean(start && !Number.isNaN(start.getTime()));
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const intlLocale = locale === "en" ? "en-US" : "es-AR";
  const date = appointment?.date
    ? new Intl.DateTimeFormat(intlLocale, {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${appointment.date}T12:00:00Z`))
    : hasStart
      ? new Intl.DateTimeFormat(intlLocale, {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: zone,
        }).format(start as Date)
      : "—";
  const hora =
    appointment?.time ||
    (hasStart
      ? new Intl.DateTimeFormat(intlLocale, {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
          timeZone: zone,
        }).format(start as Date)
      : "—");
  return {
    nombre: recipient?.name || "Nombre",
    apellido: recipient?.lastName || "Apellido",
    fecha: date,
    hora,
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

/** Renders an approved WhatsApp template's body with sample data from one recipient. */
export function renderTemplateBody(
  body: string,
  recipient: MessageRecipient | null,
  businessName: string,
  locale = "es",
  timeZone?: string,
): string {
  const values = messageValues(recipient, businessName, locale, timeZone);
  const named: Record<string, string> = {
    ...values,
    customer_name: values.nombre,
    customer_first_name: values.nombre,
    customer_last_name: values.apellido,
    business_name: businessName,
    appointment_date: values.fecha,
    appointment_time: values.hora,
    booking_code: values.codigo,
    appointment_service: values.servicio,
    business_address: "",
    business_phone: "",
    appointment_location_address: "",
    survey_link: "",
  };
  const positional = [
    values.nombre,
    businessName,
    values.fecha,
    values.hora,
    values.codigo,
    values.servicio,
    "",
    "",
  ];
  return body.replaceAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (match, name: string) => {
    if (name in named) return named[name] || "—";
    const index = Number(name);
    return Number.isInteger(index) && index > 0 && index <= positional.length
      ? positional[index - 1] || "—"
      : match;
  });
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

/** Pie de baja que el servidor agrega a cada mensaje. */
export function messageOptOutFooter(locale = "es"): string {
  return locale === "en"
    ? "Reply BAJA to stop receiving messages."
    : "Para no recibir más mensajes, enviá BAJA.";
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
    whatsapp: ["businesses", businessId, "channels", "whatsapp"],
    whatsappTemplates: ["businesses", businessId, "channels", "whatsapp", "templates"],
  };
}

/** Estado de la conexión WhatsApp Cloud API de este negocio. */
export function useBusinessWhatsapp(businessId: string) {
  const query = useQuery({
    queryKey: messageKeys(businessId).whatsapp,
    queryFn: async () =>
      normalizeBusinessWhatsapp(
        await api<BusinessWhatsappOverview | WhatsappConnection>(
          `/api/businesses/${businessId}/channels/whatsapp`,
        ),
      ),
  });
  return {
    ...query,
    data: query.data ?? null,
    connected: isWhatsappCloudConnected(query.data),
  };
}

/** Plantillas aprobadas en la WABA de este negocio (GET /channels/whatsapp/templates). */
export function useBusinessWhatsappTemplates(businessId: string, enabled = true) {
  return useQuery({
    queryKey: messageKeys(businessId).whatsappTemplates,
    enabled,
    queryFn: async () =>
      normalizeWhatsappTemplates(
        await api<BusinessWhatsappTemplates | WhatsappTemplate[]>(
          `/api/businesses/${businessId}/channels/whatsapp/templates`,
        ),
      ),
  });
}

/** Guardar credenciales, verificar/conectar y crear plantillas por negocio. */
export function useBusinessWhatsappMutations(businessId: string) {
  const queryClient = useQueryClient();
  const base = `/api/businesses/${businessId}/channels/whatsapp`;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: messageKeys(businessId).whatsapp });
    void queryClient.invalidateQueries({ queryKey: messageKeys(businessId).whatsappTemplates });
  };
  return {
    save: useMutation({
      mutationFn: (body: WhatsappBusinessConnectionInput) =>
        api<BusinessWhatsappOverview | WhatsappConnection>(base, { method: "PUT", body }),
      onSuccess: refresh,
    }),
    connect: useMutation({
      mutationFn: () =>
        api<BusinessWhatsappOverview | WhatsappConnection>(`${base}/connect`, {
          method: "POST",
        }),
      onSuccess: refresh,
    }),
    createTemplates: useMutation({
      mutationFn: () =>
        api<{ created: number; error: string | null; templates?: WhatsappTemplate[] }>(
          `${base}/templates`,
          { method: "POST" },
        ),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: () =>
        api<BusinessWhatsappOverview | WhatsappConnection>(base, { method: "DELETE" }),
      onSuccess: refresh,
    }),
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
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: campaigns });
    void queryClient.invalidateQueries({
      queryKey: ["businesses", businessId, "messages", "deliveries"],
    });
  };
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
