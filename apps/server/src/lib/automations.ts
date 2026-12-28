import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  AUTOMATION_EVENTS,
  addDays,
  type EmailAction,
  emailTemplate,
  fieldsBody,
  formatPrice,
  fromMinorUnits,
  instantToZoned,
  renderEmailText,
  renderJsonTemplate,
  renderTemplate,
  type SmsAction,
  smsTemplate,
  smsText,
  todayIn,
  toMinorUnits,
  type WebhookAction,
  type WebhookAuth,
  type WhatsappAction,
  whatsappVariables,
  zonedTimeToInstant,
} from "@nyspero/core";
import { and, asc, eq, gt, inArray, isNull, like, lt, lte, or, sql } from "drizzle-orm";
import { type Config, waMeLinksEnabled } from "../config.ts";
import { type Db, runWithTenant } from "../db/client.ts";
import {
  type Appointment,
  type Automation,
  type AutomationDelivery,
  appointments,
  automationDeliveries,
  automations,
  type Business,
  businesses,
  type Customer,
  customers,
  type Location,
  locations,
} from "../db/schema.ts";
import type { CalendarSync } from "./calendar-sync.ts";
import { isInternalAddress } from "./client-ip.ts";
import type { Email } from "./email.ts";
import { businessOrigin } from "./origin.ts";
import type { Payments } from "./payments.ts";
import type { Sms, SmsMessageState } from "./sms.ts";
import { markSurveySent, surveyCodeFor, surveyHold, surveyUrl, usesSurveyLink } from "./surveys.ts";
import { activeBusinessOrigin, isWaMeMode, waMeDedupeKey, waMeUrl } from "./wa-me.ts";
import type { Whatsapp, WhatsappStatusUpdate, WhatsappVariable } from "./whatsapp.ts";

/** Reminders and follow-ups that came due while the server was down still go out, up to this late. */
const GRACE_MS = 15 * 60_000;
/** Waits before each retry of a failed delivery; after the last one it is marked failed. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000];
const TIMEOUT_MS = 10_000;
/** How long the delivery history is kept. */
const HISTORY_DAYS = 30;
/**
 * A text's price comes after it's sent, sometimes after its last update: messages without
 * one are asked about again this often, for this long, this many per sweep.
 */
const SMS_RECHECK_MS = 10 * 60_000;
const SMS_PRICE_WINDOW_MS = 24 * 60 * 60_000;
const SMS_RECHECKS_PER_SWEEP = 10;

export function newAutomationSecret() {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

/** Where an online appointment happens while its call's link isn't there yet. */
const ONLINE_PLACE = { es: "En línea", en: "Online" } as const;

type AppointmentWithCustomer = {
  appointment: Pick<
    Appointment,
    | "code"
    | "status"
    | "startsAt"
    | "endsAt"
    | "serviceName"
    | "resourceName"
    | "priceAmount"
    | "answers"
    | "source"
    | "sourceLabel"
    | "mode"
    | "meetingUrl"
    | "bookingLinkName"
  >;
  customer: Pick<Customer, "firstName" | "lastName" | "phone" | "email">;
  location?: Pick<Location, "name" | "address"> | null;
};

/** Every value an automation can send about one appointment, by group as placeholders name them. */
export function automationValues(
  business: Business,
  { appointment, customer, location }: AppointmentWithCustomer,
  event: string,
  appUrl: string,
  previousStartsAt?: Date,
  /** The survey's link, only in a flow that runs when the appointment ends. */
  surveyLink?: string | null,
): Record<string, unknown> {
  const tz = business.timezone;
  const start = instantToZoned(appointment.startsAt.getTime(), tz);
  const end = instantToZoned(appointment.endsAt.getTime(), tz);
  const previous = previousStartsAt ? instantToZoned(previousStartsAt.getTime(), tz) : null;
  const day = new Date(`${start.date}T12:00:00Z`);
  return {
    event,
    appointment: {
      code: appointment.code,
      status: appointment.status,
      date: start.date,
      time: start.time,
      time_text: new Intl.DateTimeFormat(business.locale, {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "UTC",
      }).format(new Date(`${start.date}T${start.time}:00Z`)),
      end_time: end.time,
      weekday: new Intl.DateTimeFormat(business.locale, {
        weekday: "long",
        timeZone: "UTC",
      }).format(day),
      date_text: new Intl.DateTimeFormat(business.locale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(day),
      starts_at: appointment.startsAt.toISOString(),
      ends_at: appointment.endsAt.toISOString(),
      service: appointment.serviceName,
      duration_minutes: Math.round(
        (appointment.endsAt.getTime() - appointment.startsAt.getTime()) / 60_000,
      ),
      professional: appointment.resourceName,
      location: location?.name ?? null,
      // An online appointment happens on its call: every message that names the place says
      // where to join instead, ready-made WhatsApp templates included.
      location_address:
        appointment.mode === "online"
          ? (appointment.meetingUrl ?? ONLINE_PLACE[business.locale === "en" ? "en" : "es"])
          : (location?.address ?? business.address),
      price:
        appointment.priceAmount === null
          ? null
          : fromMinorUnits(appointment.priceAmount, business.currency),
      price_text:
        appointment.priceAmount === null
          ? null
          : formatPrice(appointment.priceAmount, business.currency),
      booked_via: appointment.sourceLabel ?? appointment.source,
      answers: Object.fromEntries(
        appointment.answers.map((answer) => [answer.label, answer.value]),
      ),
      previous_date: previous?.date ?? null,
      previous_time: previous?.time ?? null,
      survey_link: surveyLink ?? null,
      meeting_link: appointment.meetingUrl ?? null,
      booking_link: appointment.bookingLinkName ?? null,
    },
    customer: {
      name: `${customer.firstName} ${customer.lastName}`,
      first_name: customer.firstName,
      last_name: customer.lastName,
      phone: customer.phone,
      phone_digits: customer.phone?.replace(/\D/g, "") ?? null,
      email: customer.email,
    },
    business: {
      name: business.name,
      phone: business.phone,
      address: business.address,
      booking_page: `${appUrl}/${business.slug}`,
      time_zone: tz,
    },
  };
}

/** A step that sends something, as opposed to one that waits. */
type SendAction = WebhookAction | WhatsappAction | EmailAction | SmsAction;

/**
 * What a step sends, fixed when it's queued: its chosen fields and extra values, its own
 * JSON, or the message for the customer.
 */
export function buildPayload(
  action: SendAction,
  values: Record<string, unknown>,
): Record<string, unknown> {
  if (action.type === "whatsapp") {
    const customer = values.customer as { phone?: string | null } | undefined;
    return {
      to: customer?.phone ?? null,
      template: action.template,
      language: action.language,
      variables: whatsappVariables(action.variables, values),
    };
  }
  if (action.type === "email") {
    const customer = values.customer as { email?: string | null } | undefined;
    const ready = emailTemplate(action.template);
    return {
      to: customer?.email ?? null,
      // Both go in the queue: which one is sent depends on the account it goes out on.
      subject: renderEmailText(action.subject, values),
      body: renderEmailText(action.body, values),
      readySubject: renderEmailText(ready?.subject[action.language] ?? "", values),
      readyBody: renderEmailText(ready?.body[action.language] ?? "", values),
    };
  }
  if (action.type === "sms") {
    const customer = values.customer as { phone?: string | null } | undefined;
    const ready = smsTemplate(action.template);
    return {
      to: customer?.phone ?? null,
      // Both go in the queue, like an email's: the account decides which one is sent.
      body: renderTemplate(action.body, values),
      readyBody: renderTemplate(ready?.body[action.language] ?? "", values),
    };
  }
  // A body written by hand, in the receiver's own format (checked when the flow was saved).
  if (action.body === "json")
    return renderJsonTemplate(action.json, values) as Record<string, unknown>;
  return fieldsBody(action, values);
}

/**
 * The steps of a flow that send, each with how long it waits after the flow fires: the
 * wait steps before it added up, plus the older all-steps wait of change triggers.
 */
export function sendingSteps(automation: Pick<Automation, "trigger" | "offsetMin" | "actions">) {
  const timed = automation.trigger === "before" || automation.trigger === "after";
  let waitMs = timed ? 0 : automation.offsetMin * 60_000;
  const steps: { action: SendAction; delayMs: number }[] = [];
  for (const action of automation.actions) {
    if (action.type === "wait") waitMs += action.minutes * 60_000;
    else steps.push({ action, delayMs: waitMs });
  }
  return steps;
}

/** A short-lived HS256 JWT, for receivers that check a JWT signed with a shared secret. */
export function signJwt(secret: string, claims: Record<string, unknown>) {
  const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  return `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;
}

/** The headers that prove who's calling, for the authentication a step uses. */
function authHeaders(auth: WebhookAuth, claims: Record<string, unknown>): Record<string, string> {
  switch (auth.type) {
    case "basic":
      return {
        authorization: `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString("base64")}`,
      };
    case "header":
      return { [auth.name.toLowerCase()]: auth.value };
    case "jwt": {
      const now = Math.floor(Date.now() / 1000);
      return {
        authorization: `Bearer ${signJwt(auth.secret, { ...claims, iat: now, exp: now + 300 })}`,
      };
    }
    default:
      return {};
  }
}

/** HMAC-SHA256 of "<timestamp>.<body>", as sent in X-Nyspero-Signature. */
export function signDelivery(secret: string, timestamp: number, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** A message going out, or gone out, on one of the install's own accounts (its environment's). */
export type DefaultAccountMessage = {
  businessId: string;
  channel: "whatsapp" | "email" | "sms";
  /** The phone number or address it goes to. */
  to: string;
  /** Its entry in the history; null for a test that isn't kept. */
  deliveryId: string | null;
};

/**
 * What a deployment can do with the messages sent on the install's own accounts (the
 * WhatsApp number, email account and texts set in its environment): hold them back, and
 * give each one an amount that the history shows. A business's own accounts never go
 * through it. Without one, every message goes out and nothing is counted.
 */
export type DefaultAccountMeter = {
  /** Whether a message may go out now. */
  allows(message: DefaultAccountMessage): Promise<boolean>;
  /**
   * After it went out, what it counts for (or null). A text is counted once the provider
   * says its price, which comes as `providerCost`.
   */
  counts(
    message: DefaultAccountMessage & { providerCost: { amount: string; currency: string } | null },
  ): Promise<{ amount: string; currency: string } | null>;
};

type SendResult = {
  ok: boolean;
  status: number | null;
  error: string | null;
  durationMs: number;
  /** Start of what the receiver answered, for tests. */
  response: string | null;
  /** The provider's id for the message. */
  messageId?: string | null;
  /** False when trying again can't help: a number that isn't on WhatsApp, say. */
  retry?: boolean;
  /** For a message: the business's own account or the install's. */
  account?: "own" | "default";
  /** The install held it back (see DefaultAccountMeter): it's skipped, not failed. */
  held?: boolean;
};

/** How far a message got: updates can arrive out of order and never go back. */
const MESSAGE_PROGRESS = ["sent", "delivered", "read"];

/** How much of a receiver's answer a test shows. */
const RESPONSE_PREVIEW_CHARS = 2_000;

export type Automations = ReturnType<typeof createAutomations>;

/**
 * Runs the businesses' automations: queues a delivery when an appointment changes,
 * finds reminders and follow-ups as they come due, and sends the queue with retries.
 * `start()` runs it every few seconds inside the server process: no extra service.
 */
export function createAutomations({
  db,
  config,
  whatsapp,
  email,
  sms,
  payments,
  calendar,
  meter = null,
}: {
  db: Db;
  config: Config;
  whatsapp: Whatsapp;
  email: Email;
  sms: Sms;
  /** Open payments are caught up on every sweep, which frees times nobody paid for. */
  payments?: Pick<Payments, "sweep">;
  /** Copies Google didn't take are tried again on every sweep. */
  calendar?: Pick<CalendarSync, "sweep">;
  /** Holds back and counts messages on the install's own accounts; none: all go out. */
  meter?: DefaultAccountMeter | null;
}) {
  type SendContext = { businessId: string; deliveryId: string | null };

  /** Null when a message may go out on the install's account; otherwise why it can't. */
  const holdBack = async (
    channel: DefaultAccountMessage["channel"],
    to: string,
    context: SendContext,
  ): Promise<SendResult | null> => {
    if (!meter) return null;
    const result = (error: string, held: boolean): SendResult => ({
      ok: false,
      status: null,
      error,
      durationMs: 0,
      response: null,
      retry: !held,
      account: "default",
      held,
    });
    try {
      return (await meter.allows({ ...context, channel, to }))
        ? null
        : result("default_account_held", true);
    } catch (error) {
      console.error("automations: the meter didn't answer", error);
      return result("default_account_unavailable", false);
    }
  };

  /** Records what a message on the install's account counted for, when the meter says. */
  const count = async (
    message: DefaultAccountMessage,
    providerCost: { amount: string; currency: string } | null,
  ) => {
    if (!meter) return;
    try {
      const charge = await meter.counts({ ...message, providerCost });
      if (charge && message.deliveryId) {
        await db
          .update(automationDeliveries)
          .set({ charge: charge.amount, chargeCurrency: charge.currency })
          .where(eq(automationDeliveries.id, message.deliveryId));
      }
    } catch (error) {
      console.error("automations: the meter didn't count a message", error);
    }
  };
  const loadAppointment = async (appointmentId: string) => {
    const [row] = await db
      .select({
        appointment: appointments,
        customer: customers,
        business: businesses,
        location: locations,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .innerJoin(businesses, eq(businesses.id, appointments.businessId))
      .leftJoin(locations, eq(locations.id, appointments.locationId))
      .where(eq(appointments.id, appointmentId));
    return row ?? null;
  };

  /** Los links wa.me son el modo por defecto: sin Cloud API, con dedupe real por entrega. */
  const usesWaMe = (business: Business) => isWaMeMode(business) && waMeLinksEnabled(config);

  /** Arma el link prellenado con el host activo del tenant para un paso de WhatsApp. */
  const waMePayload = async (
    business: Business,
    values: Record<string, unknown>,
    requestOrigin?: string,
  ) => {
    const origin = await activeBusinessOrigin(db, config, business, requestOrigin);
    const customer = (values.customer ?? {}) as { first_name?: string; phone?: string | null };
    const appointment = (values.appointment ?? {}) as {
      code?: string;
      service?: string;
      starts_at?: string;
    };
    return {
      origin,
      waMeUrl: waMeUrl({
        business,
        origin,
        phone: customer.phone,
        customerName: customer.first_name,
        serviceName: appointment.service,
        startsAt: appointment.starts_at,
        code: appointment.code,
      }),
    };
  };

  /**
   * Refuses addresses inside the server's network unless the install allows them, and plain
   * http anywhere else: appointment data only crosses the internet encrypted.
   */
  const checkDestination = async (url: URL) => {
    const plain = url.protocol === "http:";
    if (config.allowPrivateWebhooks && !plain) return;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host)
      ? [host]
      : (await lookup(host, { all: true })).map((entry) => entry.address);
    const anyInternal = addresses.length === 0 || addresses.some(isInternalAddress);
    if (anyInternal && !config.allowPrivateWebhooks) throw new Error("internal_address");
    if (plain && !addresses.every(isInternalAddress)) throw new Error("https_required");
  };

  const post = async (
    secret: string,
    action: WebhookAction,
    event: string,
    deliveryId: string,
    payload: Record<string, unknown>,
    { readResponse = false, test = false } = {},
  ): Promise<SendResult> => {
    const body = JSON.stringify(payload);
    const startedAt = performance.now();
    const timestamp = Math.floor(Date.now() / 1000);
    const elapsed = () => Math.round(performance.now() - startedAt);
    try {
      const url = new URL(action.url);
      await checkDestination(url);
      // The step's own headers, then its authentication, then ours (which can't be replaced).
      const custom = Object.fromEntries(action.headers.map((h) => [h.name.toLowerCase(), h.value]));
      const res = await fetch(url, {
        method: action.method,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...custom,
          ...authHeaders(action.auth, { iss: "nyspero", event, delivery: deliveryId }),
          "content-type": "application/json",
          ...(test ? { "x-nyspero-test": "true" } : {}),
          "user-agent": "Nyspero-Webhooks/1.0",
          "x-nyspero-event": event,
          "x-nyspero-delivery": deliveryId,
          "x-nyspero-timestamp": String(timestamp),
          "x-nyspero-signature": `sha256=${signDelivery(secret, timestamp, body)}`,
        },
        body,
      });
      let response: string | null = null;
      if (readResponse) response = (await res.text()).slice(0, RESPONSE_PREVIEW_CHARS);
      else await res.body?.cancel();
      const ok = res.status >= 200 && res.status < 300;
      return {
        ok,
        status: res.status,
        error: ok ? null : `HTTP ${res.status}`,
        durationMs: elapsed(),
        response,
      };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.name === "TimeoutError"
            ? "timeout"
            : // fetch wraps network errors: the cause says what happened (ECONNREFUSED…).
              ((error.cause as { code?: string } | undefined)?.code ?? error.message)
          : String(error);
      return {
        ok: false,
        status: null,
        error: message.slice(0, 300),
        durationMs: elapsed(),
        response: null,
      };
    }
  };

  /** Sends a queued WhatsApp message, or says why it can't go. */
  const sendWhatsapp = async (
    payload: Record<string, unknown>,
    callback: string,
    context: SendContext,
    channel: string | null = "whatsapp",
  ): Promise<SendResult> => {
    const refuse = (error: string): SendResult => ({
      ok: false,
      status: null,
      error,
      durationMs: 0,
      response: null,
      retry: false,
    });
    if (channel === "wa_me") {
      const link = payload.waMeUrl;
      return typeof link === "string" && link.startsWith("https://wa.me/")
        ? {
            ok: true,
            status: 200,
            error: null,
            durationMs: 0,
            response: link,
            retry: false,
          }
        : refuse("wa_me_link_missing");
    }
    const { to, template, language, variables } = payload;
    if (typeof to !== "string" || !to) return refuse("whatsapp_no_phone");
    const sender = await whatsapp.sender();
    if (!sender) return refuse("whatsapp_not_connected");
    if (sender.source === "default") {
      const held = await holdBack("whatsapp", to, context);
      if (held) return held;
    }
    const result = await whatsapp.send(sender, {
      to,
      template: String(template),
      language: String(language),
      variables: (variables ?? []) as WhatsappVariable[],
      callback,
    });
    return { ...result, account: sender.source };
  };

  /** Sends a queued email, or says why it can't go. */
  const sendEmail = async (
    business: Pick<Business, "name" | "email">,
    payload: Record<string, unknown>,
    context: SendContext,
  ): Promise<SendResult> => {
    const refuse = (error: string): SendResult => ({
      ok: false,
      status: null,
      error,
      durationMs: 0,
      response: null,
      retry: false,
    });
    const to = payload.to;
    if (typeof to !== "string" || !to) return refuse("email_no_address");
    const sender = await email.sender();
    if (!sender) return refuse("email_not_connected");
    // The account from the environment only carries the ready-made texts: when an install
    // shares it between clients, its reputation is everybody's.
    const own = sender.source === "own";
    if (!own) {
      const held = await holdBack("email", to, context);
      if (held) return held;
    }
    const result = await email.send(sender, {
      to,
      fromName: business.name,
      replyTo: business.email,
      subject: String((own && payload.subject) || payload.readySubject),
      body: String((own && payload.body) || payload.readyBody),
    });
    return { ...result, account: sender.source };
  };

  /**
   * Twilio reports on a text at the address given with it, which has to be reachable from
   * the internet; on a machine of one's own, the sweep asks instead.
   */
  const reachable = !/^https?:\/\/(localhost|127\.|\[::1\]|[^/]*\.localhost)/i.test(config.appUrl);

  /** Sends a queued text, or says why it can't go. */
  const sendSms = async (
    payload: Record<string, unknown>,
    deliveryId: string | null,
    context: SendContext,
  ): Promise<SendResult> => {
    const refuse = (error: string): SendResult => ({
      ok: false,
      status: null,
      error,
      durationMs: 0,
      response: null,
      retry: false,
    });
    const to = payload.to;
    if (typeof to !== "string" || !to) return refuse("sms_no_phone");
    const sender = await sms.sender();
    if (!sender) return refuse("sms_not_connected");
    // Like email, the environment's account only carries the ready-made texts.
    const own = sender.source === "own";
    const body = smsText(String((own && payload.body) || payload.readyBody)).trim();
    if (!body) return refuse("sms_empty");
    if (!own) {
      const held = await holdBack("sms", to, context);
      if (held) return held;
    }
    const result = await sms.send(sender, {
      to,
      body,
      ...(deliveryId && reachable ? { statusUrl: sms.statusUrl(deliveryId) } : {}),
    });
    return { ...result, account: sender.source };
  };

  /** Records what Twilio says about a text: how far it got and what it cost. */
  const recordSmsState = async (
    deliveryId: string,
    state: SmsMessageState | null,
    now = Date.now(),
  ) => {
    const [delivery] = await db
      .select({
        messageStatus: automationDeliveries.messageStatus,
        account: automationDeliveries.account,
        charge: automationDeliveries.charge,
        payload: automationDeliveries.payload,
        businessId: automations.businessId,
      })
      .from(automationDeliveries)
      .innerJoin(automations, eq(automations.id, automationDeliveries.automationId))
      .where(eq(automationDeliveries.id, deliveryId));
    if (!delivery) return;
    const progressed =
      state?.status &&
      state.status !== "failed" &&
      MESSAGE_PROGRESS.indexOf(state.status) >
        MESSAGE_PROGRESS.indexOf(delivery.messageStatus ?? "");
    await db
      .update(automationDeliveries)
      .set({
        messageCheckedAt: new Date(now),
        ...(state?.cost ? { cost: state.cost, costCurrency: state.currency } : {}),
        ...(state?.status === "failed"
          ? { status: "failed" as const, messageStatus: "failed", error: state.error }
          : progressed
            ? { messageStatus: state.status }
            : {}),
      })
      .where(eq(automationDeliveries.id, deliveryId));
    // A text on the install's account counts once its price is known, and only once.
    if (state?.cost && delivery.account === "default" && delivery.charge === null) {
      await count(
        {
          businessId: delivery.businessId,
          channel: "sms",
          to: String(delivery.payload.to ?? ""),
          deliveryId,
        },
        { amount: state.cost, currency: state.currency ?? "USD" },
      );
    }
  };

  /**
   * Asks Twilio about texts still without a price: its report can come before the price,
   * or not reach a server that isn't on the internet.
   */
  const checkSmsPrices = async (now = Date.now(), limit = SMS_RECHECKS_PER_SWEEP) => {
    const unpriced = await db
      .select({ id: automationDeliveries.id, messageId: automationDeliveries.messageId })
      .from(automationDeliveries)
      .where(
        and(
          like(automationDeliveries.messageId, "SM%"),
          isNull(automationDeliveries.cost),
          gt(automationDeliveries.sentAt, new Date(now - SMS_PRICE_WINDOW_MS)),
          lt(automationDeliveries.sentAt, new Date(now - 60_000)),
          or(
            isNull(automationDeliveries.messageCheckedAt),
            lt(automationDeliveries.messageCheckedAt, new Date(now - SMS_RECHECK_MS)),
          ),
        ),
      )
      .orderBy(asc(automationDeliveries.sentAt))
      .limit(limit);
    for (const { id, messageId } of unpriced) {
      if (messageId) await recordSmsState(id, await sms.messageState(messageId), now);
    }
    return unpriced.length;
  };

  const findBusiness = async (id: string) => {
    const [business] = await db.select().from(businesses).where(eq(businesses.id, id));
    return business;
  };

  /** Sends one queued delivery and records the outcome, scheduling a retry if it failed. */
  const send = async (delivery: AutomationDelivery, automation: Automation, now: number) => {
    const skip = (error: string) =>
      db
        .update(automationDeliveries)
        .set({ status: "skipped", error })
        .where(eq(automationDeliveries.id, delivery.id));
    const step = sendingSteps(automation).find((item) => item.action.id === delivery.actionId);
    // The step was removed from the flow after this was queued.
    if (!step) return skip("step_removed");
    const { action } = step;
    // Cancelled (or a no-show) while it waited: no reminder, late "you're booked" or review
    // request for an appointment that didn't happen. Notices sent right away still go out:
    // what they report did happen. A flow about that very change still runs.
    const waited =
      automation.trigger === "before" || automation.trigger === "after" || step.delayMs > 0;
    if (delivery.appointmentId && waited) {
      const [appointment] = await db
        .select({ status: appointments.status })
        .from(appointments)
        .where(eq(appointments.id, delivery.appointmentId));
      if (appointment?.status === "cancelled" && delivery.event !== AUTOMATION_EVENTS.cancelled) {
        return skip("appointment_cancelled");
      }
      if (appointment?.status === "no_show" && delivery.event !== AUTOMATION_EVENTS.no_show) {
        return skip("appointment_no_show");
      }
    }
    const business = await findBusiness(automation.businessId);
    if (!business) return skip("business_removed");
    // A survey goes out while the business has them on, and once a month per customer.
    const survey =
      automation.trigger === "after" && delivery.appointmentId && usesSurveyLink(action)
        ? delivery.appointmentId
        : null;
    if (survey) {
      const hold = await surveyHold(db, business, survey, now);
      if (hold) return skip(hold);
    }
    const context = { businessId: business.id, deliveryId: delivery.id };
    const result =
      action.type === "whatsapp"
        ? await sendWhatsapp(delivery.payload, delivery.id, context, delivery.channel)
        : action.type === "email"
          ? await sendEmail(business, delivery.payload, context)
          : action.type === "sms"
            ? await sendSms(delivery.payload, delivery.id, context)
            : await post(automation.secret, action, delivery.event, delivery.id, delivery.payload);
    if (result.held) {
      await db
        .update(automationDeliveries)
        .set({ status: "skipped", error: result.error, account: "default" })
        .where(eq(automationDeliveries.id, delivery.id));
      return;
    }
    const attempts = delivery.attempts + 1;
    const retryIn = result.retry === false ? undefined : RETRY_DELAYS_MS[attempts - 1];
    await db
      .update(automationDeliveries)
      .set({
        attempts,
        responseStatus: result.status,
        error: result.error,
        ...(result.messageId ? { messageId: result.messageId, messageStatus: "sent" } : {}),
        ...(result.account ? { account: result.account } : {}),
        ...(result.ok
          ? { status: "sent" as const, sentAt: new Date(now) }
          : retryIn === undefined
            ? { status: "failed" as const }
            : { nextAttemptAt: new Date(now + retryIn) }),
      })
      .where(eq(automationDeliveries.id, delivery.id));
    if (survey && result.ok) await markSurveySent(db, business, survey, now);
    // Texts count once their price is known (recordSmsState); the rest right away.
    if (
      result.ok &&
      result.account === "default" &&
      action.type !== "webhook" &&
      action.type !== "sms"
    ) {
      await count(
        {
          ...context,
          channel: action.type,
          to: String(delivery.payload.to ?? ""),
        },
        null,
      );
    }
  };

  /**
   * En producción nyspero_app es NOBYPASSRLS: sin app.business_id las consultas a tablas con
   * RLS devuelven vacío. `businesses` no tiene RLS, así que permite descubrir los tenants
   * antes de abrir el contexto de cada unidad de trabajo en segundo plano.
   */
  const businessIds = async () =>
    (await db.select({ id: businesses.id }).from(businesses)).map((row) => row.id);

  /** Business dueño de un flujo, incluso si el job corre sin contexto de Host. */
  const findAutomationBusiness = async (automationId: string) => {
    const [direct] = await db
      .select({ businessId: automations.businessId })
      .from(automations)
      .where(eq(automations.id, automationId));
    if (direct) return direct.businessId;
    for (const id of await businessIds()) {
      const [found] = await runWithTenant(id, () =>
        db
          .select({ businessId: automations.businessId })
          .from(automations)
          .where(eq(automations.id, automationId)),
      );
      if (found) return found.businessId;
    }
    return null;
  };

  /** Reminders y follow-ups vencidos de un solo negocio, con su tenant fijado. */
  const sweepBusiness = async (now: number) => {
    const timed = await db
      .select()
      .from(automations)
      .where(and(eq(automations.active, true), inArray(automations.trigger, ["before", "after"])));
    for (const automation of timed) {
      const offset = automation.offsetMin * 60_000;
      const before = automation.trigger === "before";
      const window = before
        ? // Due at start - offset; only for appointments booked before that moment.
          and(
            gt(appointments.startsAt, new Date(Math.max(now, now - GRACE_MS + offset))),
            lte(appointments.startsAt, new Date(now + offset)),
            lte(
              appointments.createdAt,
              sql`${appointments.startsAt} - make_interval(mins => ${automation.offsetMin})`,
            ),
          )
        : and(
            gt(appointments.endsAt, new Date(now - GRACE_MS - offset)),
            lte(appointments.endsAt, new Date(now - offset)),
          );
      const due = await db
        .select({
          appointment: appointments,
          customer: customers,
          business: businesses,
          location: locations,
        })
        .from(appointments)
        .innerJoin(customers, eq(customers.id, appointments.customerId))
        .innerJoin(businesses, eq(businesses.id, appointments.businessId))
        .leftJoin(locations, eq(locations.id, appointments.locationId))
        .where(
          and(
            eq(appointments.businessId, automation.businessId),
            eq(appointments.status, "confirmed"),
            window,
          ),
        );
      const event = AUTOMATION_EVENTS[automation.trigger];
      const steps = sendingSteps(automation);
      const asksSurvey = !before && steps.some(({ action }) => usesSurveyLink(action));
      for (const row of due) {
        const at = before ? row.appointment.startsAt : row.appointment.endsAt;
        // The link is made now; its hours start when the message goes out.
        const origin = businessOrigin(config, row.business);
        const surveyLink =
          asksSurvey && row.business.surveyEnabled
            ? surveyUrl(origin, await surveyCodeFor(db, row.business.id, row.appointment.id))
            : null;
        const values = automationValues(row.business, row, event, origin, undefined, surveyLink);
        const waMe = usesWaMe(row.business);
        const waMeExtra = waMe ? await waMePayload(row.business, values) : null;
        for (const { action, delayMs } of steps) {
          const channel = waMe && action.type === "whatsapp" ? "wa_me" : action.type;
          await db
            .insert(automationDeliveries)
            .values({
              automationId: automation.id,
              actionId: action.id,
              appointmentId: row.appointment.id,
              // A moved appointment gets a new reminder for its new time.
              dedupeKey:
                channel === "wa_me"
                  ? waMeDedupeKey({
                      businessId: row.business.id,
                      appointmentId: row.appointment.id,
                      event,
                      actionId: action.id,
                      at: at.toISOString(),
                    })
                  : `${automation.id}:${action.id}:${row.appointment.id}:${at.toISOString()}`,
              event,
              payload: {
                ...buildPayload(action, values),
                ...(channel === "wa_me" ? (waMeExtra ?? {}) : {}),
              },
              nextAttemptAt: new Date(now + delayMs),
              channel,
            })
            .onConflictDoNothing();
        }
      }
    }
  };

  let running = false;

  return {
    /**
     * Queues the business's automations for a change to an appointment. Never fails the
     * request that made the change: problems are logged.
     */
    async emit(
      appointmentId: string,
      trigger: "created" | "rescheduled" | "cancelled" | "no_show",
      previousStartsAt?: Date,
      requestOrigin?: string,
    ) {
      try {
        const row = await loadAppointment(appointmentId);
        if (!row) return;
        await runWithTenant(row.business.id, async () => {
          const list = await db
            .select()
            .from(automations)
            .where(
              and(
                eq(automations.businessId, row.business.id),
                eq(automations.trigger, trigger),
                eq(automations.active, true),
              ),
            );
          if (list.length === 0) return;
          const event = AUTOMATION_EVENTS[trigger];
          const values = automationValues(
            row.business,
            row,
            event,
            businessOrigin(config, row.business),
            previousStartsAt,
          );
          const waMe = usesWaMe(row.business);
          const waMeExtra = waMe ? await waMePayload(row.business, values, requestOrigin) : null;
          const rows = await Promise.all(
            list.flatMap((automation) =>
              sendingSteps(automation).map(async ({ action, delayMs }) => {
                const channel = waMe && action.type === "whatsapp" ? "wa_me" : action.type;
                return {
                  automationId: automation.id,
                  actionId: action.id,
                  appointmentId,
                  event,
                  payload: {
                    ...buildPayload(action, values),
                    ...(channel === "wa_me" ? (waMeExtra ?? {}) : {}),
                  },
                  dedupeKey:
                    channel === "wa_me"
                      ? waMeDedupeKey({
                          businessId: row.business.id,
                          appointmentId,
                          event,
                          actionId: action.id,
                          at: row.appointment.startsAt.toISOString(),
                        })
                      : undefined,
                  // Steps after a wait: queued now, sent when the wait is over.
                  nextAttemptAt: new Date(Date.now() + delayMs),
                  channel,
                };
              }),
            ),
          );
          if (rows.length > 0) {
            await db.insert(automationDeliveries).values(rows).onConflictDoNothing();
          }
        });
      } catch (error) {
        console.error("automations: could not queue", trigger, error);
      }
    },

    /** Queues reminders and follow-ups that have come due (each only once per time). */
    async sweep(now = Date.now()) {
      const ids = await businessIds();
      // Cada job auxiliar consulta tablas con RLS: se ejecuta una vez por negocio.
      for (const id of ids) {
        await runWithTenant(id, async () => {
          await payments?.sweep(now);
        });
      }
      for (const id of ids) {
        await runWithTenant(id, async () => {
          await calendar?.sweep(now);
        });
      }
      for (const id of ids) {
        await runWithTenant(id, () => sweepBusiness(now));
      }
      await db
        .delete(automationDeliveries)
        .where(lt(automationDeliveries.createdAt, new Date(now - HISTORY_DAYS * 86_400_000)));
      let remaining = SMS_RECHECKS_PER_SWEEP;
      for (const id of ids) {
        if (remaining <= 0) break;
        remaining -= await runWithTenant(id, () => checkSmsPrices(now, remaining));
      }
    },

    checkSmsPrices,

    /** Records what Twilio reports about one of the texts sent from here. */
    async recordSmsReport(deliveryId: string) {
      const [delivery] = await db
        .select({
          messageId: automationDeliveries.messageId,
          automationId: automationDeliveries.automationId,
        })
        .from(automationDeliveries)
        .where(eq(automationDeliveries.id, deliveryId));
      if (!delivery?.messageId) return;
      const businessId = await findAutomationBusiness(delivery.automationId);
      if (!businessId) return;
      // The report itself isn't trusted: Twilio is asked about the message.
      const state = await sms.messageState(delivery.messageId);
      await runWithTenant(businessId, () => recordSmsState(deliveryId, state));
    },

    /** Sends what's due in the queue. */
    async deliverDue(now = Date.now(), limit = 25) {
      const due: { delivery: AutomationDelivery; automation: Automation }[] = [];
      for (const id of await businessIds()) {
        due.push(
          ...(await runWithTenant(id, () =>
            db
              .select({ delivery: automationDeliveries, automation: automations })
              .from(automationDeliveries)
              .innerJoin(automations, eq(automations.id, automationDeliveries.automationId))
              .where(
                and(
                  eq(automationDeliveries.status, "pending"),
                  lte(automationDeliveries.nextAttemptAt, new Date(now)),
                ),
              )
              .orderBy(asc(automationDeliveries.nextAttemptAt))
              .limit(limit),
          )),
        );
      }
      due.sort((a, b) => a.delivery.nextAttemptAt.getTime() - b.delivery.nextAttemptAt.getTime());
      const selected = due.slice(0, limit);
      for (const { delivery, automation } of selected) {
        await runWithTenant(automation.businessId, () => send(delivery, automation, now));
      }
      return selected.length;
    },

    /** Records what WhatsApp reports about messages sent from here; others are ignored. */
    async recordWhatsappStatuses(updates: WhatsappStatusUpdate[]) {
      for (const update of updates) {
        const [delivery] = await db
          .select({
            id: automationDeliveries.id,
            messageStatus: automationDeliveries.messageStatus,
          })
          .from(automationDeliveries)
          .where(eq(automationDeliveries.messageId, update.messageId));
        if (!delivery) continue;
        if (update.status === "failed") {
          await db
            .update(automationDeliveries)
            .set({ status: "failed", messageStatus: "failed", error: update.error })
            .where(eq(automationDeliveries.id, delivery.id));
          continue;
        }
        const reached = MESSAGE_PROGRESS.indexOf(update.status);
        if (reached <= MESSAGE_PROGRESS.indexOf(delivery.messageStatus ?? "")) continue;
        await db
          .update(automationDeliveries)
          .set({ messageStatus: update.status })
          .where(eq(automationDeliveries.id, delivery.id));
      }
    },

    /**
     * Runs a flow right away and returns how each step answered, with one of the
     * business's appointments or example data. A saved automation's test is signed with
     * its secret and shows in its history; a draft's is signed with a throwaway secret.
     */
    async test(
      business: Business,
      flow: Pick<Automation, "trigger" | "actions"> & { id?: string; secret?: string },
      {
        appointmentId,
        actionId,
        requestOrigin,
      }: {
        appointmentId?: string | null;
        actionId?: string;
        requestOrigin?: string;
      } = {},
    ) {
      return runWithTenant(business.id, async () => {
        const row = appointmentId ? await loadAppointment(appointmentId) : null;
        if (appointmentId && row?.business.id !== business.id) {
          throw new Error("appointment_not_found");
        }
        const event = AUTOMATION_EVENTS[flow.trigger];
        // Waits are skipped: a test shows right away how each system answers.
        const steps = sendingSteps({ ...flow, offsetMin: 0 })
          .map((step) => step.action)
          .filter((action) => !actionId || action.id === actionId);
        // Tested with one of the business's appointments, a survey step sends that
        // appointment's own link, open from now: what the customer would get, ready to answer.
        const origin = businessOrigin(config, business, requestOrigin);
        const surveyLink =
          row && flow.trigger === "after" && steps.some((action) => usesSurveyLink(action))
            ? surveyUrl(origin, await surveyCodeFor(db, row.business.id, row.appointment.id))
            : null;
        if (row && surveyLink)
          await markSurveySent(db, row.business, row.appointment.id, Date.now());
        const values = row
          ? automationValues(row.business, row, event, origin, undefined, surveyLink)
          : sampleValues(business, event, origin);
        const waMe = usesWaMe(business);
        const waMeExtra = waMe && row ? await waMePayload(business, values, requestOrigin) : null;
        const secret = flow.secret ?? `whsec_test_${randomBytes(12).toString("base64url")}`;
        return Promise.all(
          steps.map(async (action) => {
            // A hand-written body goes exactly as written; a test says so in a header instead.
            const channel = waMe && action.type === "whatsapp" ? "wa_me" : action.type;
            const payload: Record<string, unknown> = {
              ...(action.type === "webhook" && action.body !== "json"
                ? { ...buildPayload(action, values), test: true }
                : buildPayload(action, values)),
              ...(channel === "wa_me" ? (waMeExtra ?? {}) : {}),
            };
            const deliveryId = randomUUID();
            const testContext = {
              businessId: business.id,
              deliveryId: flow.id ? deliveryId : null,
            };
            // A message is real even in a test, so it only goes to a real appointment's customer:
            // the example data's phone number and address are made up and could be somebody's.
            const result =
              action.type === "webhook"
                ? await post(secret, action, event, deliveryId, payload, {
                    readResponse: true,
                    test: true,
                  })
                : !row
                  ? {
                      ok: false,
                      status: null,
                      error: "whatsapp_needs_appointment",
                      durationMs: 0,
                      response: null,
                    }
                  : action.type === "email"
                    ? await sendEmail(business, payload, testContext)
                    : action.type === "sms"
                      ? await sendSms(payload, flow.id ? deliveryId : null, testContext)
                      : await sendWhatsapp(payload, deliveryId, testContext, channel);
            if (flow.id) {
              await db.insert(automationDeliveries).values({
                id: deliveryId,
                automationId: flow.id,
                actionId: action.id,
                appointmentId: row?.appointment.id ?? null,
                event,
                payload,
                status: result.ok ? "sent" : "failed",
                attempts: 1,
                responseStatus: result.status,
                error: result.error,
                nextAttemptAt: new Date(),
                sentAt: result.ok ? new Date() : null,
                messageId: "messageId" in result ? (result.messageId ?? null) : null,
                messageStatus:
                  "messageId" in result && result.messageId && result.ok ? "sent" : null,
                channel,
                account: "account" in result ? (result.account ?? null) : null,
              });
            }
            // A test's message on the install's account counts like any other.
            if (
              result.ok &&
              "account" in result &&
              result.account === "default" &&
              (action.type === "whatsapp" || action.type === "email")
            ) {
              await count(
                { ...testContext, channel: action.type, to: String(payload.to ?? "") },
                null,
              );
            }
            return { actionId: action.id, event, payload, ...result };
          }),
        );
      });
    },

    /** Runs the sweep and the sender every `intervalMs` until `stop()`. */
    start(intervalMs = 15_000) {
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          // El tick es segundo plano: no hereda el tenant de ninguna petición.
          await runWithTenant(null, async () => {
            await this.sweep();
            while ((await this.deliverDue()) > 0) {
              // Keep going while there's a backlog.
            }
          });
        } catch (error) {
          console.error("automations:", error);
        } finally {
          running = false;
        }
      };
      const timer = setInterval(tick, intervalMs);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}

/** The same example appointment the builder previews: in 3 days at 10:00, Ana's haircut. */
export function sampleValues(business: Business, event: string, appUrl: string) {
  const startsAt = new Date(
    zonedTimeToInstant(addDays(todayIn(business.timezone), 3), 10 * 60, business.timezone),
  );
  return automationValues(
    business,
    {
      appointment: {
        code: "K7Q4XM",
        status: "confirmed",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        serviceName: "Corte clásico",
        resourceName: "Juan",
        priceAmount: toMinorUnits(18_000, business.currency),
        answers: [],
        source: "online",
        sourceLabel: null,
        mode: "in_person",
        meetingUrl: null,
        bookingLinkName: null,
      },
      customer: {
        firstName: "Ana",
        lastName: "Pérez",
        phone: "+573001234567",
        email: "ana@example.com",
      },
      location: { name: business.name, address: business.address },
    },
    event,
    appUrl,
    undefined,
    // A test carries an example link: it opens the "no longer open" page.
    surveyUrl(appUrl, "EJEMPLO1"),
  );
}
