import { eq, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { runWithTenant } from "../db/client.ts";
import { businesses } from "../db/schema.ts";
import { findBusinessForKey, findBusinessWithAccess } from "../lib/access.ts";
import { bearerToken } from "../lib/api-keys.ts";
import { apiError, type BusinessEnv, type Deps, parseBody, requireUser } from "../lib/http.ts";
import { apiKeyRoutes } from "./api-keys.ts";
import { appointmentRoutes } from "./appointments.ts";
import { automationRoutes } from "./automations.ts";
import { bookingLinkRoutes } from "./booking-links.ts";
import { cashRoutes } from "./cash.ts";
import { businessChannelRoutes } from "./channels.ts";
import { customerRoutes } from "./customers.ts";
import { depositRoutes } from "./deposits.ts";
import { domainRoutes } from "./domains.ts";
import { giftCardRoutes } from "./gift-cards.ts";
import { hoursRoutes } from "./hours.ts";
import { imageRoutes } from "./images.ts";
import { locationRoutes } from "./locations.ts";
import { messageRoutes } from "./messages.ts";
import { notificationsPreviewRoutes } from "./notifications-preview.ts";
import { paymentRoutes } from "./payments.ts";
import { productAttributeRoutes } from "./product-attributes.ts";
import { productRoutes } from "./products.ts";
import { professionalRoutes } from "./professionals.ts";
import { reportRoutes } from "./reports.ts";
import { saleRoutes } from "./sales.ts";
import { serviceRoutes } from "./services.ts";
import { stockRoutes } from "./stock.ts";
import { surveyRoutes } from "./surveys.ts";
import { waitingRoomRoutes } from "./waiting-room.ts";

/**
 * What a professional may call: their own agenda (the appointment routes narrow it to
 * them), plus the reads it needs. Everything else is for the business's admins.
 */
const PROFESSIONAL_ROUTES: [string, RegExp][] = [
  ["GET", /^\/appointments$/],
  ["POST", /^\/appointments$/],
  ["GET", /^\/appointments\/slots$/],
  ["GET", /^\/appointments\/[^/]+\/slots$/],
  ["PATCH", /^\/appointments\/[^/]+$/],
  ["GET", /^\/customers$/],
  ["GET", /^\/services$/],
  ["GET", /^\/professionals$/],
  ["GET", /^\/hours$/],
  ["GET", /^\/locations$/],
  ["GET", /^\/waiting-room$/],
  ["POST", /^\/appointments\/[^/]+\/(start|finish)$/],
];

/**
 * Everything under /api/businesses/:businessId/… that the business's own people manage.
 * The middleware checks access once and hands the business and the user's role to every
 * route.
 */
export function businessScopedRoutes(deps: Deps) {
  return new Hono<BusinessEnv>()
    .use(async (c, next) => {
      const businessId = c.req.param("businessId") ?? "";
      // businesses has no RLS, so we can resolve the target id first. Access checks
      // read business_members / api_keys and subscription checks read subscriptions /
      // resources / usage_counters — all RLS-protected — so the tenant must be set
      // before them, not only before the route handlers.
      const [target] = await deps.db
        .select({ id: businesses.id })
        .from(businesses)
        .where(or(eq(businesses.id, businessId), eq(businesses.shortId, businessId)))
        .limit(1);
      await runWithTenant(target?.id ?? null, async () => {
        // An AI agent's admin key works like an admin, except for managing keys themselves.
        const token = bearerToken(c);
        const hostBusiness = c.get("hostBusiness");
        const { business, access } = token
          ? await findBusinessForKey(deps.db, token, businessId, hostBusiness)
          : await findBusinessWithAccess(deps.db, requireUser(c), businessId, hostBusiness);
        if (access.apiKey && /^\/api\/businesses\/[^/]+\/api-keys/.test(c.req.path)) {
          throw apiError(403, "forbidden");
        }
        if (access.role === "professional") {
          const path = c.req.path.replace(/^\/api\/businesses\/[^/]+/, "");
          const allowed = PROFESSIONAL_ROUTES.some(
            ([method, pattern]) => method === c.req.method && pattern.test(path),
          );
          if (!allowed) throw apiError(403, "forbidden");
        }
        if (c.req.method === "POST") {
          const path = c.req.path.replace(/^\/api\/businesses\/[^/]+/, "");
          if (path === "/services" || path === "/professionals" || path === "/appointments") {
            await deps.subscriptions.requireActiveSubscription(business.id);
            if (path === "/professionals") {
              await deps.subscriptions.checkLimit(business.id, "profesionales");
            }
            if (path === "/appointments")
              await deps.subscriptions.checkLimit(business.id, "turnos");
          }
        }
        c.set("business", business);
        c.set("access", access);
        await next();
      });
    })
    .get("/subscription", async (c) => {
      const state = await deps.subscriptions.subscriptionState(c.get("business"));
      return c.json({
        plan: state.plan,
        subscription: state.subscription,
        trialDaysLeft: state.trialDaysLeft,
        activa: state.activa,
        usage: {
          periodo: state.periodo,
          turnosCreados: state.uso.turnosCreados,
          avisosEnviados: state.uso.avisosEnviados,
          maxTurnosMes: state.plan.maxTurnosMes,
          maxProfesionales: state.plan.maxProfesionales,
        },
        planes: await deps.subscriptions.activePlans(),
      });
    })
    .post("/subscription/plan", async (c) => {
      const business = c.get("business");
      const role = c.get("access").role;
      if (role !== "admin" && role !== "owner") throw apiError(403, "forbidden");
      const { planId } = await parseBody(c, z.object({ planId: z.string().min(1) }));
      return c.json(await deps.subscriptionBilling.createPlanCheckout(business.id, planId));
    })
    .route("/domains", domainRoutes(deps))
    .route("/locations", locationRoutes(deps))
    .route("/services", serviceRoutes(deps))
    .route("/booking-links", bookingLinkRoutes(deps))
    .route("/professionals", professionalRoutes(deps))
    .route("/appointments", appointmentRoutes(deps))
    .route("/customers", customerRoutes(deps))
    .route("/messages", messageRoutes(deps))
    .route("/sales", saleRoutes(deps))
    .route("/cash", cashRoutes(deps))
    .route("/reports", reportRoutes(deps))
    .route("/surveys", surveyRoutes(deps))
    .route("/deposits", depositRoutes(deps))
    .route("/payments", paymentRoutes(deps))
    .route("/gift-cards", giftCardRoutes(deps))
    .route("/products", productRoutes(deps))
    .route("/product-attributes", productAttributeRoutes(deps))
    .route("/stock-movements", stockRoutes(deps))
    .route("/images", imageRoutes(deps))
    .route("/api-keys", apiKeyRoutes(deps))
    .route("/automations", automationRoutes(deps))
    .route("/channels", businessChannelRoutes(deps))
    .route("/waiting-room", waitingRoomRoutes(deps))
    .route("/notifications/preview", notificationsPreviewRoutes(deps))
    .route("/", hoursRoutes(deps));
}
