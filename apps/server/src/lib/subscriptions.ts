import { todayIn } from "@nyspero/core";
import { and, asc, count, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  businesses,
  type Plan,
  plans,
  resources,
  type Subscription,
  subscriptions,
  usageCounters,
} from "../db/schema.ts";
import { apiError } from "./http.ts";
import type { Queryable } from "./schedules.ts";

/** Duración del trial de cada comercio nuevo (y del backfill de instalaciones previas). */
export const TRIAL_DAYS = 14;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const DEFAULT_TIMEZONE = "America/Argentina/Buenos_Aires";

export type LimitType = "turnos" | "profesionales";
export type SubscriptionState = { subscription: Subscription; plan: Plan };

/** Período mensual "YYYY-MM" en la zona horaria del comercio. */
export function periodFor(timezone: string, now: number = Date.now()): string {
  return todayIn(timezone, now).slice(0, 7);
}

export function createSubscriptions({ db }: { db: Db }) {
  /** Busca un plan por código; el reader puede ser la DB o una transacción abierta. */
  const planByCode = async (codigo: Plan["codigo"], reader: Queryable = db) => {
    const [plan] = await reader.select().from(plans).where(eq(plans.codigo, codigo)).limit(1);
    if (!plan) throw apiError(500, "internal_error");
    return plan;
  };

  /** Planes activos, ordenados por precio (centavos ARS). */
  const activePlans = async () =>
    db.select().from(plans).where(eq(plans.activo, true)).orderBy(asc(plans.precioMensualARS));

  /**
   * Backfill lazy: los comercios anteriores a F2 no tenían suscripción y reciben un trial
   * de 14 días la primera vez que se comprueba su acceso.
   */
  const ensureSubscription = async (
    reader: Queryable,
    businessId: string,
    now: Date,
  ): Promise<SubscriptionState> => {
    const [current] = await reader
      .select({ subscription: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.businessId, businessId))
      .limit(1);
    if (current) return current;

    const plan = await planByCode("trial", reader);
    await reader
      .insert(subscriptions)
      .values({
        businessId,
        planId: plan.id,
        estado: "trial",
        trialHasta: new Date(now.getTime() + TRIAL_MS),
      })
      .onConflictDoNothing();
    const [created] = await reader
      .select({ subscription: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.businessId, businessId))
      .limit(1);
    if (!created) throw apiError(500, "internal_error");
    return created;
  };

  /** 402 subscription_required si el trial venció o la suscripción está morosa/cancelada. */
  const requireActiveIn = async (
    reader: Queryable,
    businessId: string,
    now: Date,
  ): Promise<SubscriptionState> => {
    const state = await ensureSubscription(reader, businessId, now);
    const { subscription } = state;
    if (subscription.estado === "cancelada" || subscription.estado === "morosa") {
      throw apiError(402, "subscription_required");
    }
    if (
      subscription.estado === "trial" &&
      subscription.trialHasta &&
      subscription.trialHasta.getTime() <= now.getTime()
    ) {
      throw apiError(402, "subscription_required");
    }
    return state;
  };

  const periodOf = async (reader: Queryable, businessId: string, now: number) => {
    const [business] = await reader
      .select({ timezone: businesses.timezone })
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);
    return periodFor(business?.timezone ?? DEFAULT_TIMEZONE, now);
  };

  /** 409 plan_limit_reached al superar maxProfesionales o maxTurnosMes del plan. */
  const checkLimit = async (
    businessId: string,
    tipo: LimitType,
    tx?: Queryable,
    now: Date = new Date(),
  ) => {
    const reader = tx ?? db;
    const { plan } = await requireActiveIn(reader, businessId, now);
    if (tipo === "profesionales") {
      if (plan.maxProfesionales === null) return;
      const [row] = await reader
        .select({ total: count() })
        .from(resources)
        .where(eq(resources.businessId, businessId));
      if ((row?.total ?? 0) >= plan.maxProfesionales) throw apiError(409, "plan_limit_reached");
      return;
    }
    if (plan.maxTurnosMes === null) return;
    const periodo = await periodOf(reader, businessId, now.getTime());
    const [counter] = await reader
      .select({ turnos: usageCounters.turnosCreados })
      .from(usageCounters)
      .where(and(eq(usageCounters.businessId, businessId), eq(usageCounters.periodo, periodo)))
      .limit(1);
    if ((counter?.turnos ?? 0) >= plan.maxTurnosMes) throw apiError(409, "plan_limit_reached");
  };

  /** Incrementa turnosCreados dentro de la misma transacción que crea la reserva. */
  const incrementTurnos = async (tx: Queryable, businessId: string, now: number = Date.now()) => {
    const periodo = await periodOf(tx, businessId, now);
    await tx
      .insert(usageCounters)
      .values({ businessId, periodo, turnosCreados: 1, avisosEnviados: 0 })
      .onConflictDoUpdate({
        target: [usageCounters.businessId, usageCounters.periodo],
        set: { turnosCreados: sql`${usageCounters.turnosCreados} + 1` },
      });
  };

  /** Suscripción, plan, período y uso del mes para la UI y la consola superadmin. */
  const subscriptionState = async (
    business: { id: string; timezone: string },
    now: Date = new Date(),
  ) => {
    const state = await ensureSubscription(db, business.id, now);
    const periodo = periodFor(business.timezone, now.getTime());
    const [counter] = await db
      .select()
      .from(usageCounters)
      .where(and(eq(usageCounters.businessId, business.id), eq(usageCounters.periodo, periodo)))
      .limit(1);
    const trialDaysLeft = state.subscription.trialHasta
      ? Math.max(
          0,
          Math.ceil(
            (state.subscription.trialHasta.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
          ),
        )
      : null;
    const { subscription } = state;
    const activa =
      subscription.estado !== "cancelada" &&
      subscription.estado !== "morosa" &&
      !(
        subscription.estado === "trial" &&
        subscription.trialHasta &&
        subscription.trialHasta <= now
      );
    return {
      ...state,
      periodo,
      uso: {
        turnosCreados: counter?.turnosCreados ?? 0,
        avisosEnviados: counter?.avisosEnviados ?? 0,
      },
      trialDaysLeft,
      activa,
    };
  };

  return {
    planByCode,
    activePlans,
    ensureSubscription: (businessId: string, now: Date = new Date()) =>
      ensureSubscription(db, businessId, now),
    requireActiveSubscription: (businessId: string, now: Date = new Date()) =>
      requireActiveIn(db, businessId, now),
    checkLimit,
    incrementTurnos,
    subscriptionState,
  };
}

export type Subscriptions = ReturnType<typeof createSubscriptions>;
