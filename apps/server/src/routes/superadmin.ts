import { randomBytes } from "node:crypto";
import { PASSWORD_MIN_LENGTH } from "@nyspero/core";
import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Business } from "../db/schema.ts";
import { businesses, domains, plans, subscriptions, superadminAudit } from "../db/schema.ts";
import { writeSuperadminAudit } from "../lib/audit.ts";
import {
  type AppEnv,
  apiError,
  type Deps,
  parseBody,
  requireApex,
  requireSuperadmin,
} from "../lib/http.ts";
import { registerCommerce, registroSchema } from "../lib/registration.ts";
import { invalidateTenantCache } from "../lib/tenant.ts";

const manualCreateSchema = registroSchema.extend({
  // La consola puede dar de alta sin pedir contraseña: se genera una inutilizable y secreta.
  password: z.string().min(PASSWORD_MIN_LENGTH).max(128).optional(),
  planId: z.string().min(1).optional(),
  trialHasta: z.iso.datetime({ offset: true }).optional(),
});

const patchSchema = z.object({
  activa: z.boolean().optional(),
  planId: z.string().min(1).optional(),
  trialHasta: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .transform((value) =>
      value === undefined ? undefined : value === null ? null : new Date(value),
    ),
  estado: z.enum(["trial", "activa", "morosa", "cancelada"]).optional(),
});

/** Consola de administración del SaaS: sólo desde el apex y sólo para superadmin. */
export function superadminRoutes(deps: Deps) {
  const { db, auth, config, subscriptions: subs } = deps;

  /** Negocio con plan, suscripción, uso del mes y dominios. */
  const viewBusiness = async (business: Business, now: Date = new Date()) => {
    const state = await subs.subscriptionState(business, now);
    const doms = await db
      .select({
        id: domains.id,
        hostname: domains.hostname,
        estado: domains.estado,
        esPrincipal: domains.esPrincipal,
      })
      .from(domains)
      .where(eq(domains.businessId, business.id))
      .orderBy(asc(domains.createdAt));
    return {
      id: business.id,
      slug: business.slug,
      name: business.name,
      activa: business.activa,
      cuit: business.cuit,
      createdAt: business.createdAt,
      plan: state.plan,
      subscription: state.subscription,
      estado: state.subscription.estado,
      trial: state.subscription.trialHasta,
      trialHasta: state.subscription.trialHasta,
      trialDaysLeft: state.trialDaysLeft,
      proximoCobro: state.subscription.proximoCobro,
      suscripcionActiva: state.activa,
      periodo: state.periodo,
      uso: state.uso,
      dominios: doms,
    };
  };

  const findBusiness = async (id: string) => {
    const [business] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!business) throw apiError(404, "business_not_found");
    return business;
  };

  return new Hono<AppEnv>()
    .use(requireApex, async (c, next) => {
      requireSuperadmin(c);
      await next();
    })

    .get("/businesses", async (c) => {
      const rows = await db.select().from(businesses).orderBy(asc(businesses.createdAt));
      const now = new Date();
      const items = [];
      for (const business of rows) items.push(await viewBusiness(business, now));
      return c.json({ businesses: items });
    })

    .post("/businesses", async (c) => {
      const actor = requireSuperadmin(c);
      const input = await parseBody(c, manualCreateSchema);
      if (input.planId) {
        const [plan] = await db
          .select({ id: plans.id })
          .from(plans)
          .where(eq(plans.id, input.planId))
          .limit(1);
        if (!plan) throw apiError(400, "validation_failed", { planId: "invalid_plan" });
      }
      const { business } = await registerCommerce({
        db,
        auth,
        config,
        subscriptions: subs,
        input: {
          ...input,
          password: input.password ?? randomBytes(24).toString("hex"),
        },
      });
      if (input.planId || input.trialHasta) {
        await db
          .update(subscriptions)
          .set({
            ...(input.planId ? { planId: input.planId, estado: "activa" as const } : {}),
            ...(input.trialHasta ? { trialHasta: new Date(input.trialHasta) } : {}),
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.businessId, business.id));
      }
      await writeSuperadminAudit(db, actor.id, "business.created", business.id, {
        slug: business.slug,
        email: input.email,
        ...(input.planId ? { planId: input.planId } : {}),
      });
      return c.json({ business: await viewBusiness(business) }, 201);
    })

    .patch("/businesses/:id", async (c) => {
      const actor = requireSuperadmin(c);
      const business = await findBusiness(c.req.param("id"));
      const input = await parseBody(c, patchSchema);
      const current = await subs.ensureSubscription(business.id);
      if (input.planId) {
        const [plan] = await db
          .select({ id: plans.id })
          .from(plans)
          .where(eq(plans.id, input.planId))
          .limit(1);
        if (!plan) throw apiError(400, "validation_failed", { planId: "invalid_plan" });
      }
      // Cambiar de trial a un plan contratado deja la suscripción activa, salvo que se
      // indique explícitamente otro estado.
      const nextEstado =
        input.estado ??
        (input.planId && current.subscription.estado === "trial" ? "activa" : undefined);

      await db.transaction(async (tx) => {
        if (input.activa !== undefined) {
          await tx
            .update(businesses)
            .set({ activa: input.activa, updatedAt: new Date() })
            .where(eq(businesses.id, business.id));
        }
        if (input.planId || nextEstado || input.trialHasta !== undefined) {
          await tx
            .update(subscriptions)
            .set({
              ...(input.planId ? { planId: input.planId } : {}),
              ...(nextEstado ? { estado: nextEstado } : {}),
              ...(input.trialHasta !== undefined ? { trialHasta: input.trialHasta } : {}),
              updatedAt: new Date(),
            })
            .where(eq(subscriptions.businessId, business.id));
        }
      });

      if (input.activa !== undefined) {
        invalidateTenantCache(db);
        auth.invalidateTrustedOrigins();
      }
      const accion =
        input.activa === false
          ? "business.suspended"
          : input.activa === true
            ? "business.activated"
            : "business.updated";
      await writeSuperadminAudit(db, actor.id, accion, business.id, { ...input });
      return c.json({ business: await viewBusiness(business) });
    })

    .delete("/businesses/:id", async (c) => {
      const actor = requireSuperadmin(c);
      const business = await findBusiness(c.req.param("id"));
      await writeSuperadminAudit(db, actor.id, "business.deleted", business.id, {
        slug: business.slug,
        name: business.name,
      });
      await db.delete(businesses).where(eq(businesses.id, business.id));
      invalidateTenantCache(db);
      auth.invalidateTrustedOrigins();
      return c.body(null, 204);
    })

    .get("/audit", async (c) => {
      const rows = await db
        .select()
        .from(superadminAudit)
        .orderBy(desc(superadminAudit.createdAt))
        .limit(100);
      return c.json({ audit: rows });
    });
}
