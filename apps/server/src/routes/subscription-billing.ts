import { Hono } from "hono";
import type { AppEnv, Deps } from "../lib/http.ts";

/** Notificación de Mercado Pago sobre el cobro de un plan del SaaS. */
export function subscriptionWebhookRoutes({ subscriptionBilling }: Deps) {
  return new Hono<AppEnv>().post("/mercadopago/subscription", async (c) => {
    const rawBody = await c.req.text();
    const result = await subscriptionBilling.activateFromWebhook({
      rawBody,
      headers: c.req.raw.headers,
      query: new URL(c.req.url).searchParams,
    });
    return c.json(result);
  });
}
