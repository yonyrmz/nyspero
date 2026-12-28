import {
  instantToZoned,
  type WHATSAPP_LANGUAGES,
  WHATSAPP_TEMPLATES,
  whatsappVariableNames,
} from "@nyspero/core";
import type { Business } from "../db/schema.ts";
import type {
  WhatsappSend,
  WhatsappSender,
  WhatsappTemplate,
  WhatsappVariable,
} from "./whatsapp.ts";

/**
 * Lo que las campañas necesitan del módulo de WhatsApp por negocio (A1). La firma de
 * `sender` se resuelve en runtime para convivir con la conexión legacy sin businessId.
 */
export type WhatsappCampaignApi = {
  sender: (businessId?: string) => Promise<WhatsappSender | null>;
  templates: (
    sender: WhatsappSender,
  ) => Promise<{ templates: WhatsappTemplate[]; error: string | null }>;
  send: (
    sender: WhatsappSender,
    message: {
      to: string;
      template: string;
      language: string;
      variables: readonly WhatsappVariable[];
    },
  ) => Promise<WhatsappSend>;
};

/**
 * `app.ts` crea el motor del sweeper antes de montar las rutas, así que las rutas
 * registran aquí la instancia de WhatsApp del proceso para que `deliverDue` la use.
 */
let registered: WhatsappCampaignApi | null = null;
const templateCache = new Map<string, { at: number; templates: WhatsappTemplate[] }>();
const TEMPLATE_TTL_MS = 60_000;

export function registerMessageWhatsapp(api: WhatsappCampaignApi | null) {
  registered = api;
  templateCache.clear();
}

export function messageWhatsapp(): WhatsappCampaignApi | null {
  return registered;
}

/** Resuelve el número conectado por negocio, tolerando la firma legacy sin argumentos. */
export async function resolveWhatsappSender(
  whatsapp: WhatsappCampaignApi,
  businessId: string,
): Promise<WhatsappSender | null> {
  const sender = whatsapp.sender as (businessId?: string) => Promise<WhatsappSender | null>;
  return sender(businessId);
}

export type WhatsappLanguage = (typeof WHATSAPP_LANGUAGES)[number];

/** Idioma de plantilla aceptado por Meta, derivado del idioma del negocio si falta. */
export function templateLanguage(
  value?: string | null,
  businessLocale?: string | null,
): WhatsappLanguage {
  const prefix = value?.trim().toLowerCase().split(/[-_]/)[0];
  if (prefix === "en" || prefix === "es") return prefix;
  return businessLocale === "en" ? "en" : "es";
}

export type CampaignTemplate = {
  name: string;
  language: string;
  variables: string[];
};

export type CampaignRecipient = {
  firstName: string;
  lastName: string;
  name: string;
  phone: string | null;
  lastAppointment: {
    code: string;
    serviceName: string;
    startsAt: string;
  };
};

async function approvedTemplates(whatsapp: WhatsappCampaignApi, sender: WhatsappSender) {
  const key = `${sender.phoneNumberId}:${sender.accessToken.slice(-8)}`;
  const cached = templateCache.get(key);
  if (cached && Date.now() - cached.at < TEMPLATE_TTL_MS) return cached.templates;
  const { templates, error } = await whatsapp.templates(sender);
  if (error) return null;
  templateCache.set(key, { at: Date.now(), templates });
  return templates;
}

/**
 * Acepta las plantillas listas de Nyspero y las aprobadas en la WABA del negocio
 * (`GET /channels/whatsapp/templates`). Null si no existe o no está aprobada.
 */
export async function campaignTemplate(
  whatsapp: WhatsappCampaignApi,
  sender: WhatsappSender,
  name: string,
  language?: string | null,
  businessLocale?: string | null,
): Promise<CampaignTemplate | null> {
  const builtIn = WHATSAPP_TEMPLATES.find((template) => template.name === name);
  if (builtIn) {
    const lang = templateLanguage(language, businessLocale);
    return {
      name: builtIn.name,
      language: lang,
      variables: whatsappVariableNames(builtIn.body[lang]),
    };
  }
  const templates = await approvedTemplates(whatsapp, sender);
  const wanted = language?.trim().toLowerCase().split(/[-_]/)[0];
  const approved = templates?.find(
    (template) =>
      template.name === name &&
      template.status.toUpperCase() === "APPROVED" &&
      template.usable !== false &&
      (!wanted || template.language.toLowerCase().split(/[-_]/)[0] === wanted),
  );
  if (!approved) return null;
  return {
    name: approved.name,
    language: approved.language || templateLanguage(language, businessLocale),
    variables: approved.variables,
  };
}

/** Valores del turno, cliente y negocio para los parámetros de la plantilla aprobada. */
export function campaignTemplateVariables(
  variables: readonly string[],
  business: Pick<Business, "name" | "address" | "phone" | "timezone" | "locale">,
  recipient: CampaignRecipient,
): WhatsappVariable[] {
  const start = instantToZoned(
    new Date(recipient.lastAppointment.startsAt).getTime(),
    business.timezone,
  );
  const locale = business.locale === "en" ? "en" : "es";
  const day = new Date(`${start.date}T12:00:00Z`);
  const dateText = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(day);
  const timeText = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    hour12: locale === "en",
    timeZone: "UTC",
  }).format(new Date(`${start.date}T${start.time}:00Z`));
  const phone = (business.phone ?? "").replace(/\D/g, "");
  const values: Record<string, string> = {
    // Nombres de WHATSAPP_VARIABLE_DATA (plantillas listas de Nyspero).
    customer_name: recipient.firstName,
    customer_first_name: recipient.firstName,
    customer_last_name: recipient.lastName,
    business_name: business.name,
    appointment_date: dateText,
    appointment_time: timeText,
    booking_code: recipient.lastAppointment.code,
    business_address: business.address ?? "",
    business_phone: phone,
    appointment_location_address: business.address ?? "",
    appointment_service: recipient.lastAppointment.serviceName,
    survey_link: "",
    // Nombres del compositor de campañas.
    nombre: recipient.firstName,
    apellido: recipient.lastName,
    fecha: start.date,
    hora: start.time,
    servicio: recipient.lastAppointment.serviceName,
    codigo: recipient.lastAppointment.code,
    negocio: business.name,
    direccion: business.address ?? "",
    telefono: phone,
  };
  const positional = [
    recipient.firstName,
    business.name,
    dateText,
    timeText,
    recipient.lastAppointment.code,
    recipient.lastAppointment.serviceName,
    business.address ?? "",
    phone,
  ];
  return variables.map((name) => {
    const key = name.toLowerCase();
    const position = /^\d+$/.test(name) ? Number(name) - 1 : -1;
    const raw = values[key] ?? (position >= 0 ? positional[position] : undefined) ?? "";
    return { name, text: raw.replace(/\s+/g, " ").trim() || "-" };
  });
}
