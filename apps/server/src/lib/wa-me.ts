/**
 * WhatsApp sin Cloud API: links `wa.me` prellenados con los datos reales del turno y el host
 * activo del tenant (subdominio o dominio propio activo). No envía mensajes por cuenta propia:
 * abre WhatsApp con el texto listo para que el comercio o el cliente lo envíe.
 *
 * Cada link que se genera para un flujo se registra en `automation_deliveries` con canal
 * `wa_me` y una `dedupe_key` única, para que un mismoturno/evento no se duplique.
 */

import { instantToZoned, type WhatsappMode } from "@nyspero/core";
import { and, desc, eq } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { type Business, domains } from "../db/schema.ts";
import { businessOrigin } from "./origin.ts";

export type { WhatsappMode };

export type WaMeDetails = {
  business: Pick<Business, "name" | "slug" | "timezone" | "locale" | "phone">;
  /** Origen público activo del tenant, sin barra final. */
  origin: string;
  /** Teléfono del destinatario, si se conoce. */
  phone?: string | null;
  customerName?: string | null;
  serviceName?: string | null;
  startsAt?: Date | string | null;
  code?: string | null;
};

const WHATSAPP_TEXT = {
  es: {
    greeting: "Hola",
    at: "en",
    service: "Servicio",
    when: "Fecha y hora",
    code: "Código",
    see: "Ver tu turno",
  },
  en: {
    greeting: "Hi",
    at: "at",
    service: "Service",
    when: "Date and time",
    code: "Booking code",
    see: "See your appointment",
  },
} as const;

function formatTime(startsAt: Date | string, timezone: string, locale: string) {
  const date = startsAt instanceof Date ? startsAt : new Date(startsAt);
  if (Number.isNaN(date.getTime())) return null;
  const zoned = instantToZoned(date.getTime(), timezone);
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${zoned.date}T12:00:00Z`));
  return `${weekday} ${zoned.time}`;
}

/** Texto prellenado: comercio, servicio, fecha/hora, código y host activo del tenant. */
export function waMeText(details: WaMeDetails): string {
  const copy = WHATSAPP_TEXT[details.business.locale === "en" ? "en" : "es"];
  const when = details.startsAt
    ? formatTime(details.startsAt, details.business.timezone, details.business.locale)
    : null;
  const lines = [
    details.customerName
      ? `${copy.greeting} ${details.customerName}, tu cita ${copy.at} ${details.business.name}.`
      : `Tu cita ${copy.at} ${details.business.name}.`,
  ];
  const info = [
    details.serviceName ? `${copy.service}: ${details.serviceName}` : null,
    when ? `${copy.when}: ${when}` : null,
    details.code ? `${copy.code}: ${details.code}` : null,
  ].filter(Boolean);
  if (info.length > 0) lines.push(info.join(" | "));
  lines.push(`${copy.see}: ${details.origin}`);
  return lines.join("\n");
}

/** Link `wa.me` con el texto ya escrito (sin credenciales ni API externa). */
export function waMeUrl(details: WaMeDetails): string {
  const digits = (details.phone ?? "").replace(/\D/g, "");
  const base = digits ? `https://wa.me/${digits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(waMeText(details))}`;
}

/** Host activo del tenant: origin de la request si pertenece al comercio, o dominio propio activo. */
export async function activeBusinessOrigin(
  db: Db,
  config: Config,
  business: Pick<Business, "id" | "slug">,
  requestOrigin?: string | null,
): Promise<string> {
  const cleaned = requestOrigin?.trim().replace(/\/+$/, "");
  if (cleaned && /^https?:\/\//i.test(cleaned)) return cleaned;
  const [domain] = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(and(eq(domains.businessId, business.id), eq(domains.estado, "activo")))
    .orderBy(desc(domains.esPrincipal), desc(domains.verifiedAt))
    .limit(1);
  if (domain) return `https://${domain.hostname}`;
  return businessOrigin(config, business);
}

/** Clave de dedupe para un link `wa.me` de un turno y evento concretos. */
export function waMeDedupeKey(input: {
  businessId: string;
  appointmentId: string;
  event: string;
  actionId?: string | null;
  at: string;
}): string {
  return `wa_me:${input.businessId}:${input.appointmentId}:${input.event}:${input.actionId ?? ""}:${input.at}`;
}

/** ¿El comercio usa links `wa.me` o Cloud API? */
export function isWaMeMode(business: Pick<Business, "whatsappMode">): boolean {
  return business.whatsappMode === "wa_me";
}
