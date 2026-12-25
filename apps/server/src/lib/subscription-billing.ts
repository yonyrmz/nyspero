import { createHmac, timingSafeEqual } from "node:crypto";
import { fromMinorUnits } from "@nyspero/core";
import { eq, or } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import {
  plans,
  type Subscription,
  subscriptions,
  subscriptionWebhookEvents,
  superadminAudit,
} from "../db/schema.ts";
import { apiError } from "./http.ts";
import { logForBusiness, withBusiness } from "./rls.ts";

const TIMEOUT_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BILLING_PERIOD_DAYS = 30;
const REJECTED_ORDER_STATUSES = new Set([
  "failed",
  "canceled",
  "cancelled",
  "refunded",
  "rejected",
  "annulled",
]);

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
const asText = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** Token global de la instalación para cobrar planes en Mercado Pago (MLA / ARS). */
export function mercadopagoAccessToken(config: Config): string | null {
  return (
    config.mercadopagoAccessToken?.trim() || process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || null
  );
}

function hmacHex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

function sameHex(given: string, expected: string): boolean {
  const a = Buffer.from(given.toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Verifica la firma HMAC-SHA256 del webhook de Mercado Pago.
 * Acepta el formato oficial `ts=…,v1=…` (sobre el manifest `ts:<request-id>:<data.id>`
 * o sobre el cuerpo) y `sha256=<hex>` sobre el cuerpo crudo. La clave es
 * MERCADOPAGO_WEBHOOK_SECRET si está definida; si no, el token global o el SECRET de la
 * instalación. Nunca se acepta un webhook sin firma válida.
 */
export function validSubscriptionWebhookSignature(
  rawBody: string,
  headers: Headers,
  config: Config,
  dataId: string | null,
): boolean {
  const signatures = [
    headers.get("x-signature"),
    headers.get("x-mp-signature"),
    headers.get("x-nyspero-signature"),
    headers.get("x-hub-signature-256"),
  ].filter((value): value is string => Boolean(value?.trim()));
  if (signatures.length === 0) return false;

  const secrets = [
    process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim(),
    mercadopagoAccessToken(config),
    config.secret?.trim(),
  ].filter((value): value is string => Boolean(value));
  const requestId = headers.get("x-request-id")?.trim() ?? "";

  for (const secret of secrets) {
    const bodyDigest = hmacHex(secret, rawBody);
    for (const header of signatures) {
      const trimmed = header.trim();
      const plain = trimmed.replace(/^sha256=/i, "");
      if (sameHex(plain, bodyDigest)) return true;

      const mp = /^ts=(\d+),v1=([a-f0-9]+)$/i.exec(trimmed);
      if (!mp?.[1] || !mp[2]) continue;
      const ts = mp[1];
      const v1 = mp[2];
      if (sameHex(v1, bodyDigest)) return true;
      if (requestId && dataId) {
        if (sameHex(v1, hmacHex(secret, `ts:${ts}:${requestId}:${dataId}`))) return true;
        if (sameHex(v1, hmacHex(secret, `${ts}:${requestId}:${dataId}`))) return true;
      }
    }
  }
  return false;
}

export type SubscriptionCheckout = {
  checkoutUrl: string;
  amount: number;
  amountCents: number;
  currency: "ARS";
  planId: string;
  paymentReference: string;
};

export type WebhookResult = {
  ok: true;
  activated: boolean;
  duplicate?: boolean;
  reason?: string;
};

export function createSubscriptionBilling({ db, config }: { db: Db; config: Config }) {
  const mpRequest = async <T>(token: string, path: string, init?: RequestInit): Promise<T> => {
    const response = await fetch(`${config.mercadopagoApiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`mercadopago ${response.status}: ${body.slice(0, 300)}`);
    }
    return (await response.json()) as T;
  };

  /** Crea una orden real de Mercado Pago para el plan elegido y guarda su referencia. */
  const createPlanCheckout = async (
    businessId: string,
    planId: string,
  ): Promise<SubscriptionCheckout> => {
    const token = mercadopagoAccessToken(config);
    if (!token) throw apiError(503, "mercadopago_not_configured");

    const [plan] = await db.select().from(plans).where(eq(plans.id, planId)).limit(1);
    if (!plan?.activo) {
      throw apiError(400, "validation_failed", { planId: "invalid_plan" });
    }
    if (plan.precioMensualARS <= 0) throw apiError(400, "plan_not_billable");

    const amountCents = plan.precioMensualARS;
    const amount = fromMinorUnits(amountCents, "ARS");
    const total = amount.toFixed(2);
    // Misma clave para el mismo comercio y plan: Mercado Pago devuelve la orden existente
    // si el botón se toca dos veces, y el webhook la reconoce por external_reference.
    const reference = `nyspero-sub:${businessId}:${plan.id}`;

    let order: { id?: unknown; checkout_url?: unknown; init_point?: unknown; status?: unknown };
    try {
      order = await mpRequest(token, "/v1/orders", {
        method: "POST",
        headers: { "X-Idempotency-Key": reference },
        body: JSON.stringify({
          type: "online",
          processing_mode: "manual",
          external_reference: reference,
          total_amount: total,
          items: [
            {
              title: `Nyspero — Plan ${plan.nombre}`,
              unit_price: total,
              quantity: 1,
            },
          ],
        }),
      });
    } catch (error) {
      logForBusiness("error", "subscription.checkout_failed", businessId, {
        planId,
        error: (error as Error).message,
      });
      throw apiError(502, "mercadopago_api_error");
    }

    const orderId = asText(order.id);
    const checkoutUrl = asText(order.checkout_url) ?? asText(order.init_point);
    if (!orderId || !checkoutUrl) {
      logForBusiness("error", "subscription.checkout_invalid_response", businessId, {
        planId,
      });
      throw apiError(502, "mercadopago_invalid_response");
    }

    await withBusiness(db, businessId, async (tx) => {
      const [current] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.businessId, businessId))
        .limit(1);
      if (current) {
        await tx
          .update(subscriptions)
          .set({
            planId: plan.id,
            paymentReference: orderId,
            checkoutReference: reference,
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.businessId, businessId));
      } else {
        await tx.insert(subscriptions).values({
          businessId,
          planId: plan.id,
          estado: "trial",
          paymentReference: orderId,
          checkoutReference: reference,
        });
      }
    });
    logForBusiness("info", "subscription.checkout_created", businessId, {
      planId,
      orderId,
      amountCents,
    });
    return {
      checkoutUrl,
      amount,
      amountCents,
      currency: "ARS",
      planId: plan.id,
      paymentReference: orderId,
    };
  };

  /** Activa la suscripción tras un webhook verificado y firmado; idempotente por orden. */
  const activateFromWebhook = async ({
    rawBody,
    headers,
    query,
  }: {
    rawBody: string;
    headers: Headers;
    query?: URLSearchParams;
  }): Promise<WebhookResult> => {
    let body: Record<string, unknown>;
    try {
      body = asRecord(JSON.parse(rawBody));
    } catch {
      throw apiError(400, "invalid_json");
    }
    const data = asRecord(body.data);
    const dataId = asText(data.id) ?? asText(body.id);
    if (!validSubscriptionWebhookSignature(rawBody, headers, config, dataId)) {
      throw apiError(401, "invalid_signature");
    }

    const candidates = [
      dataId,
      asText(query?.get("data.id")),
      asText(body.paymentReference),
      asText(body.payment_reference),
      asText(body.external_reference),
      asText(body.externalReference),
      asText(body.id),
    ].filter((value): value is string => Boolean(value?.trim()));

    // Mercado Pago avisa de cambios de estado: una orden rechazada nunca activa el plan.
    const token = mercadopagoAccessToken(config);
    if (token && dataId) {
      const order = await mpRequest<{ status?: string; status_detail?: string }>(
        token,
        `/v1/orders/${encodeURIComponent(dataId)}`,
      ).catch(() => null);
      if (order?.status && REJECTED_ORDER_STATUSES.has(order.status.toLowerCase())) {
        logForBusiness("info", "subscription.webhook_rejected_payment", null, {
          orderId: dataId,
          status: order.status,
        });
        return { ok: true, activated: false, reason: "payment_not_approved" };
      }
    }

    const [subscription] = candidates.length
      ? await db
          .select()
          .from(subscriptions)
          .where(
            or(
              ...candidates.map((value) => eq(subscriptions.paymentReference, value)),
              ...candidates.map((value) => eq(subscriptions.checkoutReference, value)),
            ),
          )
          .limit(1)
      : [];
    if (!subscription) return { ok: true, activated: false, reason: "unknown_reference" };

    const result = await activateSubscription(subscription, headers.get("x-request-id") ?? dataId);
    logForBusiness("info", "subscription.webhook_processed", subscription.businessId, {
      ...result,
      planId: subscription.planId,
      paymentReference: subscription.paymentReference,
    });
    return result;
  };

  const activateSubscription = async (
    subscription: Subscription,
    eventId: string | null,
  ): Promise<WebhookResult> => {
    const businessId = subscription.businessId;
    return withBusiness(db, businessId, async (tx) => {
      const reference = subscription.paymentReference ?? subscription.checkoutReference;
      if (!reference) return { ok: true as const, activated: false, reason: "no_reference" };

      // El libro de eventos da idempotencia a nivel de base, incluso con entregas concurrentes.
      const [inserted] = await tx
        .insert(subscriptionWebhookEvents)
        .values({
          paymentReference: reference,
          businessId,
          planId: subscription.planId,
          eventId,
        })
        .onConflictDoNothing()
        .returning({ paymentReference: subscriptionWebhookEvents.paymentReference });
      if (!inserted) return { ok: true as const, activated: false, duplicate: true };

      const now = new Date();
      const proximoCobro = new Date(now.getTime() + BILLING_PERIOD_DAYS * DAY_MS);
      await tx
        .update(subscriptions)
        .set({
          estado: "activa",
          planId: subscription.planId,
          proximoCobro,
          trialHasta: null,
          updatedAt: now,
        })
        .where(eq(subscriptions.businessId, businessId));

      await tx.insert(superadminAudit).values({
        actorId: null,
        accion: "subscription.activated",
        targetBusinessId: businessId,
        metadata: {
          planId: subscription.planId,
          paymentReference: reference,
          checkoutReference: subscription.checkoutReference,
          eventId,
          proximoCobro: proximoCobro.toISOString(),
        },
      });
      return { ok: true as const, activated: true };
    });
  };

  return { createPlanCheckout, activateFromWebhook, validSubscriptionWebhookSignature };
}

export type SubscriptionBilling = ReturnType<typeof createSubscriptionBilling>;
