import type { BusinessRole } from "@nyspero/core";
import { and, eq, or } from "drizzle-orm";
import type { SessionUser } from "../auth.ts";
import type { Db } from "../db/client.ts";
import { type Business, businesses, businessMembers } from "../db/schema.ts";
import { findApiKey } from "./api-keys.ts";
import { apiError } from "./http.ts";

/**
 * How a user works in one business. The instance "owner" can do everything everywhere;
 * an "admin" everything in that business; a "professional" only their own appointments.
 */
export type BusinessAccess = {
  role: "owner" | BusinessRole;
  resourceId: string | null;
  /** Set when an AI agent calls with an admin access key instead of a signed-in user. */
  apiKey?: { id: string; name: string };
};

/** A business by its id or by the short id admin URLs use. */
function byIdOrShortId(ref: string) {
  return or(eq(businesses.id, ref), eq(businesses.shortId, ref));
}

/** On a tenant host, a different business is invisible: 404, never 403. */
function assertSameTenant(
  business: Business | undefined,
  hostBusiness: Business | null | undefined,
) {
  if (hostBusiness && business?.id !== hostBusiness.id) throw apiError(404, "not_found");
}

/**
 * The business and the user's access to it. Returns 404 (not 403) when they have none,
 * so the business's existence is not leaked.
 */
export async function findBusinessWithAccess(
  db: Db,
  user: SessionUser,
  businessId: string,
  hostBusiness?: Business | null,
): Promise<{ business: Business; access: BusinessAccess }> {
  if (user.role === "owner") {
    const [business] = await db.select().from(businesses).where(byIdOrShortId(businessId));
    assertSameTenant(business, hostBusiness);
    if (!business) throw apiError(404, "business_not_found");
    return { business, access: { role: "owner", resourceId: null } };
  }
  const [row] = await db
    .select({
      business: businesses,
      role: businessMembers.role,
      resourceId: businessMembers.resourceId,
    })
    .from(businesses)
    .innerJoin(businessMembers, eq(businessMembers.businessId, businesses.id))
    .where(and(byIdOrShortId(businessId), eq(businessMembers.userId, user.id)));
  assertSameTenant(row?.business, hostBusiness);
  if (!row) throw apiError(404, "business_not_found");
  return { business: row.business, access: { role: row.role, resourceId: row.resourceId } };
}

/** The business, if the user may see it at all (any role). */
export async function findAccessibleBusiness(
  db: Db,
  user: SessionUser,
  businessId: string,
  hostBusiness?: Business | null,
) {
  return (await findBusinessWithAccess(db, user, businessId, hostBusiness)).business;
}

/** The business, if the user manages it: the instance owner or one of its admins. */
export async function findManagedBusiness(
  db: Db,
  user: SessionUser,
  businessId: string,
  hostBusiness?: Business | null,
) {
  const { business, access } = await findBusinessWithAccess(db, user, businessId, hostBusiness);
  if (access.role === "professional") throw apiError(403, "forbidden");
  return business;
}

/**
 * The business an admin access key belongs to, acting as one of its admins. Keys of other
 * businesses get 401 like unknown ones; agent keys can't reach the admin API.
 */
export async function findBusinessForKey(
  db: Db,
  token: string,
  businessId: string,
  hostBusiness?: Business | null,
): Promise<{ business: Business; access: BusinessAccess }> {
  const key = await findApiKey(db, token);
  if (!key) throw apiError(401, "invalid_key");
  const [business] = await db.select().from(businesses).where(byIdOrShortId(businessId));
  assertSameTenant(business, hostBusiness);
  if (!business || business.id !== key.businessId) throw apiError(401, "invalid_key");
  if (key.kind !== "admin") throw apiError(403, "forbidden");
  return {
    business,
    access: { role: "admin", resourceId: null, apiKey: { id: key.id, name: key.name } },
  };
}
