import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { Auth, SessionUser } from "../auth.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import type { Business } from "../db/schema.ts";
import type { BusinessAccess } from "./access.ts";
import type { Automations } from "./automations.ts";
import type { BookingGuard } from "./booking-guard.ts";
import type { CalendarSync } from "./calendar-sync.ts";
import type { Email } from "./email.ts";
import type { Notifications } from "./notifications.ts";
import type { Payments } from "./payments.ts";
import type { Sms } from "./sms.ts";
import type { SubscriptionBilling } from "./subscription-billing.ts";
import type { Subscriptions } from "./subscriptions.ts";
import type { Whatsapp } from "./whatsapp.ts";

export type Deps = {
  db: Db;
  auth: Auth;
  config: Config;
  guard: BookingGuard;
  automations: Automations;
  whatsapp: Whatsapp;
  email: Email;
  sms: Sms;
  payments: Payments;
  notifications: Notifications;
  calendar: CalendarSync;
  subscriptions: Subscriptions;
  subscriptionBilling: SubscriptionBilling;
};
export type AppEnv = {
  Variables: {
    user: SessionUser | null;
    /** Tenant resolved from the request's Host, null on the apex. */
    hostBusiness: Business | null;
    /** Canonical public origin of this request (https://{host}, or APP_URL in development). */
    requestOrigin: string;
    /** Normalized Host header. */
    host: string;
  };
};
/** Routes under /api/businesses/:businessId, after access was checked. */
export type BusinessEnv = {
  Variables: AppEnv["Variables"] & { business: Business; access: BusinessAccess };
};

export type ApiErrorBody = { error: { code: string; fields?: Record<string, string> } };

/**
 * Errors carry a stable `code` (e.g. "slug_taken") that the web app translates.
 * Field errors map an input name to a code.
 */
export function apiError(
  status: ContentfulStatusCode,
  code: string,
  fields?: Record<string, string>,
): HTTPException {
  const body: ApiErrorBody = { error: fields ? { code, fields } : { code } };
  return new HTTPException(status, { res: Response.json(body, { status }) });
}

export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw apiError(400, "invalid_json");
  }
  return validateWith(schema, body);
}

/** Parses `value`, or answers 400 with one error code per field. */
export function validateWith<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.code === "custom" ? issue.message : issue.code;
  }
  throw apiError(400, "validation_failed", fields);
}

export function requireUser<E extends AppEnv>(c: Context<E>): SessionUser {
  const user = c.get("user");
  if (!user) throw apiError(401, "unauthorized");
  return user;
}

export function requireOwner<E extends AppEnv>(c: Context<E>): SessionUser {
  const user = requireUser(c);
  if (user.role !== "owner") throw apiError(403, "forbidden");
  return user;
}

export function requireSuperadmin<E extends AppEnv>(c: Context<E>): SessionUser {
  const user = requireUser(c);
  // El owner de la instalación también gobierna la consola del SaaS.
  if (user.role !== "superadmin" && user.role !== "owner") throw apiError(403, "forbidden");
  return user;
}

/** Las rutas del apex (registro, planes, superadmin) dan 404 en un host de tenant. */
export function assertApex<E extends AppEnv>(c: Context<E>): void {
  if (c.get("hostBusiness")) throw apiError(404, "not_found");
}

export async function requireApex<E extends AppEnv>(c: Context<E>, next: () => Promise<void>) {
  assertApex(c);
  await next();
}
