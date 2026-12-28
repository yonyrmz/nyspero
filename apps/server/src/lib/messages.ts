import { addDays, instantToZoned, isDateString, zonedTimeToInstant } from "@nyspero/core";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { type Db, runWithTenant } from "../db/client.ts";
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  appointments,
  type Business,
  businesses,
  customers,
  type MessageCampaign,
  type MessageChannel,
  type MessageDelivery,
  type MessageSegment,
  messageCampaigns,
  messageDeliveries,
} from "../db/schema.ts";
import type { Email } from "./email.ts";
import { apiError } from "./http.ts";

/** How many email deliveries one `deliverDue` tick sends at most. */
const DEFAULT_LIMIT = 25;
/** Waits before each retry of a failed send; after the last one it is marked failed. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000];

export type MessageRecipient = {
  customerId: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string | null;
  phone: string | null;
  lastAppointment: {
    id: string;
    code: string;
    serviceName: string;
    startsAt: string;
    status: AppointmentStatus;
  };
};

export type MessagePreview = { count: number; recipients: MessageRecipient[] };

export type MessageCampaignInput = {
  name: string;
  channel: MessageChannel;
  segment: MessageSegment;
  message: string;
  scheduledAt?: string | Date | null;
};

export type DeliveryCounts = {
  pending: number;
  ready: number;
  sent: number;
  failed: number;
  skipped: number;
  total: number;
};

const VARIABLES = ["nombre", "apellido", "fecha", "hora", "servicio", "codigo", "negocio"] as const;

/** Rellena las siete variables del compositor; las desconocidas quedan intactas. */
export function renderMessage(
  template: string,
  vars: Record<(typeof VARIABLES)[number], string>,
): string {
  let text = template;
  for (const key of VARIABLES) text = text.replaceAll(`{{${key}}}`, vars[key] ?? "");
  return text;
}

/** Pie obligatorio con la instrucción de baja, en el idioma del negocio. */
export function optOutFooter(business: Pick<Business, "locale" | "email" | "phone">): string {
  return business.locale === "en"
    ? "Reply BAJA to stop receiving messages."
    : "Para no recibir más mensajes, enviá BAJA.";
}

/**
 * Link wa.me prellenado: apunta al teléfono del negocio y lleva el texto ya redactado.
 * Nunca envía nada por cuenta propia; el comercio decide cuándo abrirlo.
 */
export function waMeLinkFor(
  business: Pick<Business, "phone">,
  text: string,
  fallbackPhone?: string | null,
): string {
  const digits = (business.phone ?? fallbackPhone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function hasSegmentFilters(segment: MessageSegment): boolean {
  return Boolean(segment.serviceId || segment.from || segment.to || segment.status);
}

function assertSegment(segment: MessageSegment) {
  if (!hasSegmentFilters(segment)) throw apiError(400, "empty_segment");
  if (segment.from && !isDateString(segment.from)) {
    throw apiError(400, "validation_failed", { "segment.from": "invalid_date" });
  }
  if (segment.to && !isDateString(segment.to)) {
    throw apiError(400, "validation_failed", { "segment.to": "invalid_date" });
  }
  if (segment.from && segment.to && segment.from > segment.to) {
    throw apiError(400, "invalid_range");
  }
  if (segment.status && !APPOINTMENT_STATUSES.includes(segment.status)) {
    throw apiError(400, "validation_failed", { "segment.status": "invalid_status" });
  }
}

function cleanSegment(segment: MessageSegment): MessageSegment {
  return {
    ...(segment.serviceId ? { serviceId: segment.serviceId } : {}),
    ...(segment.from ? { from: segment.from } : {}),
    ...(segment.to ? { to: segment.to } : {}),
    ...(segment.status ? { status: segment.status } : {}),
  };
}

function parseScheduledAt(value: string | Date | null | undefined): Date | null {
  if (value === undefined || value === null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw apiError(400, "validation_failed", { scheduledAt: "invalid_date" });
  }
  return date;
}

export type MessagesDeps = {
  db: Db;
  email: Pick<Email, "sender" | "send">;
};

/**
 * Campañas a clientes con turnos: segmentación, render de variables, dedupe y envío de email.
 * Bajo RLS se usa siempre dentro de `businessScopedRoutes` (que fija `app.business_id`).
 * `deliverDue` es el callback que el orquestador conecta al loop de `automations.start()`.
 */
export function createMessages({ db, email }: MessagesDeps) {
  /** Reintentos en memoria del proceso, para no golpear al proveedor en cada tick. */
  const retries = new Map<string, { attempts: number; nextAt: number }>();

  const findBusiness = async (businessId: string) => {
    const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
    if (!business) throw apiError(404, "business_not_found");
    return business;
  };

  const findCampaign = async (businessId: string, campaignId: string) => {
    const [campaign] = await db
      .select()
      .from(messageCampaigns)
      .where(and(eq(messageCampaigns.businessId, businessId), eq(messageCampaigns.id, campaignId)));
    if (!campaign) throw apiError(404, "campaign_not_found");
    return campaign;
  };

  /** Destinatarios con turno en el negocio, sin baja, deduplicados por cliente (último turno). */
  const preview = async (businessId: string, segment: MessageSegment): Promise<MessagePreview> => {
    assertSegment(segment);
    const business = await findBusiness(businessId);
    const from = segment.from ? zonedTimeToInstant(segment.from, 0, business.timezone) : null;
    const to = segment.to ? zonedTimeToInstant(addDays(segment.to, 1), 0, business.timezone) : null;
    const rows = await db
      .select({
        customerId: customers.id,
        firstName: customers.firstName,
        lastName: customers.lastName,
        email: customers.email,
        phone: customers.phone,
        appointmentId: appointments.id,
        code: appointments.code,
        serviceName: appointments.serviceName,
        startsAt: appointments.startsAt,
        status: appointments.status,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .where(
        and(
          eq(appointments.businessId, businessId),
          eq(customers.businessId, businessId),
          eq(customers.optOutMessages, false),
          segment.serviceId ? eq(appointments.serviceId, segment.serviceId) : undefined,
          from !== null ? gte(appointments.startsAt, new Date(from)) : undefined,
          to !== null ? lt(appointments.startsAt, new Date(to)) : undefined,
          segment.status ? eq(appointments.status, segment.status) : undefined,
        ),
      )
      .orderBy(desc(appointments.startsAt), asc(appointments.id));

    const seen = new Set<string>();
    const recipients: MessageRecipient[] = [];
    for (const row of rows) {
      if (seen.has(row.customerId)) continue;
      seen.add(row.customerId);
      recipients.push({
        customerId: row.customerId,
        firstName: row.firstName,
        lastName: row.lastName,
        name: `${row.firstName} ${row.lastName}`,
        email: row.email,
        phone: row.phone,
        lastAppointment: {
          id: row.appointmentId,
          code: row.code,
          serviceName: row.serviceName,
          startsAt: row.startsAt.toISOString(),
          status: row.status,
        },
      });
    }
    return { count: recipients.length, recipients };
  };

  const renderFor = (business: Business, template: string, recipient: MessageRecipient) => {
    const start = instantToZoned(
      new Date(recipient.lastAppointment.startsAt).getTime(),
      business.timezone,
    );
    const text = renderMessage(template, {
      nombre: recipient.firstName,
      apellido: recipient.lastName,
      fecha: start.date,
      hora: start.time,
      servicio: recipient.lastAppointment.serviceName,
      codigo: recipient.lastAppointment.code,
      negocio: business.name,
    });
    return `${text.trimEnd()}\n\n${optOutFooter(business)}`;
  };

  const create = async (businessId: string, input: MessageCampaignInput) => {
    assertSegment(input.segment);
    const business = await findBusiness(businessId);
    const now = new Date();
    const scheduledAt = parseScheduledAt(input.scheduledAt);
    const { recipients } = await preview(businessId, input.segment);
    const eligible = recipients.filter((recipient) =>
      input.channel === "email" ? Boolean(recipient.email) : Boolean(recipient.phone),
    );
    if (eligible.length === 0) throw apiError(400, "no_recipients");

    const campaignId = crypto.randomUUID();
    // wa.me no envía: sus links quedan listos al instante (o al llegar la fecha programada).
    const status =
      input.channel === "wa_me" && (!scheduledAt || scheduledAt <= now) ? "sent" : "scheduled";
    const campaign = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(messageCampaigns)
        .values({
          id: campaignId,
          businessId,
          name: input.name,
          channel: input.channel,
          segment: cleanSegment(input.segment),
          message: input.message,
          status,
          scheduledAt: status === "scheduled" ? scheduledAt : null,
        })
        .returning();
      await tx.insert(messageDeliveries).values(
        eligible.map((recipient) => {
          const renderedText = renderFor(business, input.message, recipient);
          const recipientAddress =
            input.channel === "email"
              ? (recipient.email ?? "").trim().toLowerCase()
              : (recipient.phone ?? "").replace(/\D/g, "");
          return {
            businessId,
            campaignId,
            customerId: recipient.customerId,
            appointmentId: recipient.lastAppointment.id,
            channel: input.channel,
            recipient: recipientAddress,
            renderedText,
            waMeUrl:
              input.channel === "wa_me"
                ? waMeLinkFor(business, renderedText, recipient.phone)
                : null,
            dedupeKey: `msg:${campaignId}:${recipient.customerId}`,
            status: input.channel === "email" ? ("pending" as const) : ("ready" as const),
          };
        }),
      );
      return created as MessageCampaign;
    });

    const deliveries = await db
      .select()
      .from(messageDeliveries)
      .where(eq(messageDeliveries.campaignId, campaign.id))
      .orderBy(asc(messageDeliveries.createdAt), asc(messageDeliveries.id));
    return { campaign: campaign as MessageCampaign, deliveries };
  };

  const list = async (businessId: string) => {
    const campaigns = await db
      .select()
      .from(messageCampaigns)
      .where(eq(messageCampaigns.businessId, businessId))
      .orderBy(desc(messageCampaigns.createdAt))
      .limit(200);
    const totals = await db
      .select({
        campaignId: messageDeliveries.campaignId,
        status: messageDeliveries.status,
        count: sql<number>`count(*)::int`.mapWith(Number),
      })
      .from(messageDeliveries)
      .where(eq(messageDeliveries.businessId, businessId))
      .groupBy(messageDeliveries.campaignId, messageDeliveries.status);
    const byCampaign = new Map<string, DeliveryCounts>();
    for (const row of totals) {
      const counts = byCampaign.get(row.campaignId) ?? {
        pending: 0,
        ready: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        total: 0,
      };
      counts[row.status] = row.count;
      counts.total += row.count;
      byCampaign.set(row.campaignId, counts);
    }
    return {
      campaigns: campaigns.map((campaign) => ({
        ...campaign,
        deliveries: byCampaign.get(campaign.id) ?? {
          pending: 0,
          ready: 0,
          sent: 0,
          failed: 0,
          skipped: 0,
          total: 0,
        },
      })),
    };
  };

  const deliveries = async (businessId: string, campaignId: string) => {
    const campaign = await findCampaign(businessId, campaignId);
    const rows = await db
      .select()
      .from(messageDeliveries)
      .where(
        and(
          eq(messageDeliveries.businessId, businessId),
          eq(messageDeliveries.campaignId, campaignId),
        ),
      )
      .orderBy(asc(messageDeliveries.createdAt), asc(messageDeliveries.id));
    return { campaign, deliveries: rows };
  };

  const cancel = async (businessId: string, campaignId: string) => {
    const campaign = await findCampaign(businessId, campaignId);
    if (campaign.status === "sent") throw apiError(409, "campaign_already_sent");
    const [updated] = await db
      .update(messageCampaigns)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(eq(messageCampaigns.id, campaign.id))
      .returning();
    if (campaign.status !== "cancelled") {
      await db
        .update(messageDeliveries)
        .set({ status: "skipped", error: "campaign_cancelled", updatedAt: new Date() })
        .where(
          and(
            eq(messageDeliveries.campaignId, campaign.id),
            inArray(messageDeliveries.status, ["pending", "ready"]),
          ),
        );
    }
    return { campaign: updated as MessageCampaign };
  };

  /** Marca (o desmarca) la baja "no molestar" de un cliente del negocio en contexto. */
  const optOut = async (customerId: string, optOutMessages: boolean) => {
    const [customer] = await db
      .update(customers)
      .set({ optOutMessages, updatedAt: new Date() })
      .where(eq(customers.id, customerId))
      .returning({ id: customers.id, optOutMessages: customers.optOutMessages });
    if (!customer) throw apiError(404, "customer_not_found");
    return { customerId: customer.id, optOutMessages: customer.optOutMessages };
  };

  /**
   * Procesa campañas `scheduled` y entregas `pending` de email, con dedupe por
   * `campaignId:customerId`, reintentos y límite por tick. Corre sin tenant fijo:
   * recorre los negocios abriendo `runWithTenant` para respetar RLS en cada uno.
   */
  const deliverDue = async (now = Date.now(), limit = DEFAULT_LIMIT): Promise<number> => {
    const cap = Math.max(1, Math.min(limit, 100));
    const businessIds = await runWithTenant(null, async () =>
      (await db.select({ id: businesses.id }).from(businesses)).map((row) => row.id),
    );

    type Job = {
      delivery: MessageDelivery;
      campaign: MessageCampaign;
      business: Business;
    };
    const due: Job[] = [];
    for (const businessId of businessIds) {
      const rows = await runWithTenant(businessId, async () => {
        const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
        if (!business) return [];
        const found = await db
          .select({ delivery: messageDeliveries, campaign: messageCampaigns })
          .from(messageDeliveries)
          .innerJoin(messageCampaigns, eq(messageCampaigns.id, messageDeliveries.campaignId))
          .where(
            and(
              eq(messageDeliveries.businessId, businessId),
              eq(messageDeliveries.channel, "email"),
              eq(messageDeliveries.status, "pending"),
              inArray(messageCampaigns.status, ["scheduled", "sending"]),
              or(
                isNull(messageCampaigns.scheduledAt),
                lte(messageCampaigns.scheduledAt, new Date(now)),
              ),
            ),
          )
          .orderBy(asc(messageDeliveries.createdAt), asc(messageDeliveries.id))
          .limit(cap);
        return found.map((row) => ({ ...row, business }));
      });
      due.push(...rows);
    }
    due.sort((a, b) => a.delivery.createdAt.getTime() - b.delivery.createdAt.getTime());

    const seen = new Set<string>();
    const selected: Job[] = [];
    for (const job of due) {
      const key = `${job.campaign.id}:${job.delivery.customerId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(job);
      if (selected.length >= cap) break;
    }

    let sent = 0;
    for (const { delivery, campaign, business } of selected) {
      const wait = retries.get(delivery.id);
      if (wait && wait.nextAt > now) continue;
      if (campaign.status === "scheduled") {
        await runWithTenant(campaign.businessId, () =>
          db
            .update(messageCampaigns)
            .set({ status: "sending", updatedAt: new Date(now) })
            .where(eq(messageCampaigns.id, campaign.id)),
        );
      }
      const outcome = await runWithTenant(campaign.businessId, async () => {
        const [customer] = await db
          .select({ optOutMessages: customers.optOutMessages })
          .from(customers)
          .where(eq(customers.id, delivery.customerId));
        if (customer?.optOutMessages) {
          await db
            .update(messageDeliveries)
            .set({ status: "skipped", error: "opt_out", updatedAt: new Date(now) })
            .where(eq(messageDeliveries.id, delivery.id));
          return "skipped" as const;
        }
        const sender = await email.sender();
        if (!sender) {
          retries.delete(delivery.id);
          await db
            .update(messageDeliveries)
            .set({ status: "failed", error: "email_not_connected", updatedAt: new Date(now) })
            .where(eq(messageDeliveries.id, delivery.id));
          return "failed" as const;
        }
        const result = await email.send(sender, {
          to: delivery.recipient,
          fromName: business.name,
          replyTo: business.email,
          subject: campaign.name,
          body: delivery.renderedText,
        });
        if (result.ok) {
          retries.delete(delivery.id);
          await db
            .update(messageDeliveries)
            .set({ status: "sent", error: null, sentAt: new Date(now), updatedAt: new Date(now) })
            .where(eq(messageDeliveries.id, delivery.id));
          return "sent" as const;
        }
        const attempts = (wait?.attempts ?? 0) + 1;
        const retryIn = result.retry ? RETRY_DELAYS_MS[attempts - 1] : undefined;
        if (retryIn !== undefined && attempts <= RETRY_DELAYS_MS.length) {
          retries.set(delivery.id, { attempts, nextAt: now + retryIn });
          await db
            .update(messageDeliveries)
            .set({ error: result.error, updatedAt: new Date(now) })
            .where(eq(messageDeliveries.id, delivery.id));
          return "retry" as const;
        }
        retries.delete(delivery.id);
        await db
          .update(messageDeliveries)
          .set({ status: "failed", error: result.error, updatedAt: new Date(now) })
          .where(eq(messageDeliveries.id, delivery.id));
        return "failed" as const;
      });
      if (outcome === "sent") sent++;
    }

    // Las campañas sin entregas pendientes pasan a `sent`.
    for (const businessId of businessIds) {
      await runWithTenant(businessId, async () => {
        const sending = await db
          .select({ id: messageCampaigns.id })
          .from(messageCampaigns)
          .where(
            and(
              eq(messageCampaigns.businessId, businessId),
              eq(messageCampaigns.status, "sending"),
            ),
          );
        for (const campaign of sending) {
          const [pending] = await db
            .select({ id: messageDeliveries.id })
            .from(messageDeliveries)
            .where(
              and(
                eq(messageDeliveries.campaignId, campaign.id),
                eq(messageDeliveries.status, "pending"),
              ),
            )
            .limit(1);
          if (!pending) {
            await db
              .update(messageCampaigns)
              .set({ status: "sent", updatedAt: new Date(now) })
              .where(eq(messageCampaigns.id, campaign.id));
          }
        }
      });
    }
    return sent;
  };

  return { preview, create, list, deliveries, cancel, optOut, deliverDue };
}

export type Messages = ReturnType<typeof createMessages>;
