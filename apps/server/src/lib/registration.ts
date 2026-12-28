import { checkSlug, PASSWORD_MIN_LENGTH, slugSchema } from "@nyspero/core";
import { eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import {
  type Business,
  businesses,
  businessMembers,
  domains,
  subscriptions,
  usageCounters,
  users,
} from "../db/schema.ts";
import { createAccount, createAccountAndSignIn } from "./accounts.ts";
import { insertBusiness } from "./businesses.ts";
import { apiError } from "./http.ts";
import { withBusiness } from "./rls.ts";
import { DEFAULT_TIMEZONE, periodFor, type Subscriptions, TRIAL_MS } from "./subscriptions.ts";
import { invalidateTenantCache, normalizeHost } from "./tenant.ts";

const email = z.string().trim().toLowerCase().pipe(z.email());

/** Alta de comercio desde /api/registro y desde la consola superadmin. */
export const registroSchema = z.object({
  nombre: z.string().trim().min(1).max(120),
  slug: slugSchema,
  email,
  password: z.string().min(PASSWORD_MIN_LENGTH).max(128),
  cuit: z
    .string()
    .trim()
    .max(24)
    .transform((value) => value.replace(/[-\s]/g, ""))
    .refine((value) => value === "" || /^\d{11}$/.test(value), "invalid_cuit")
    .transform((value) => value || null)
    .optional(),
});
export type RegistroInput = z.infer<typeof registroSchema>;

/** Código de problema de un slug, o null si está libre: checkSlug + businesses + domains. */
export async function slugAvailability(
  db: Db,
  config: Config,
  slug: string,
): Promise<string | null> {
  const problem = checkSlug(slug);
  if (problem) return `slug_${problem}`;
  const [taken] = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.slug, slug))
    .limit(1);
  if (taken) return "slug_taken";
  const appDomain = normalizeHost(config.appDomain) ?? "nyspero.com.ar";
  const [domain] = await db
    .select({ id: domains.id })
    .from(domains)
    .where(inArray(domains.hostname, [slug, `${slug}.${appDomain}`]))
    .limit(1);
  if (domain) return "slug_taken";
  return null;
}

/**
 * Crea la cuenta (con sesión si es self-service), el negocio en borrador, su pertenencia
 * de admin, la suscripción en trial de 14 días y el contador de uso del mes.
 */
export async function registerCommerce({
  db,
  auth,
  config,
  subscriptions: subscriptionService,
  input,
  signInContext,
}: {
  db: Db;
  auth: Auth;
  config: Config;
  subscriptions: Subscriptions;
  input: RegistroInput;
  /** Presente en /api/registro: crea la cuenta y devuelve la cookie de sesión. */
  signInContext?: Context;
}): Promise<{ userId: string; business: Business; response?: Response }> {
  const problem = await slugAvailability(db, config, input.slug);
  if (problem) throw apiError(409, problem, { slug: problem });
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (existing) throw apiError(409, "email_taken", { email: "email_taken" });

  const account = { name: input.nombre, email: input.email, password: input.password };
  let userId: string;
  let response: Response | undefined;
  if (signInContext) {
    const signed = await createAccountAndSignIn(signInContext, auth, account);
    if (!signed.userId) throw apiError(409, "email_taken", { email: "email_taken" });
    userId = signed.userId;
    response = signed.response;
  } else {
    userId = await createAccount(auth, account);
  }

  const businessId = crypto.randomUUID();
  try {
    // Bajo RLS, todas las tablas del tenant exigen app.business_id desde el primer insert.
    const business = await withBusiness(db, businessId, async (tx) => {
      const { business: created } = await insertBusiness(tx, {
        id: businessId,
        name: input.nombre,
        slug: input.slug,
        timezone: DEFAULT_TIMEZONE,
        currency: "ARS",
        locale: "es",
        activa: true,
        cuit: input.cuit ?? null,
      });
      const now = new Date();
      const trialPlan = await subscriptionService.planByCode("trial", tx);
      await tx.insert(businessMembers).values({ businessId: created.id, userId, role: "admin" });
      await tx.insert(subscriptions).values({
        businessId: created.id,
        planId: trialPlan.id,
        estado: "trial",
        trialHasta: new Date(now.getTime() + TRIAL_MS),
      });
      await tx.insert(usageCounters).values({
        businessId: created.id,
        periodo: periodFor(DEFAULT_TIMEZONE, now.getTime()),
        turnosCreados: 0,
        avisosEnviados: 0,
      });
      return created;
    });
    invalidateTenantCache(db);
    auth.invalidateTrustedOrigins();
    return { userId, business, response };
  } catch (error) {
    // No dejamos una cuenta huérfana si falla la creación del comercio.
    await db.delete(users).where(eq(users.id, userId));
    throw error;
  }
}
