import { addDays, todayIn, zonedTimeToInstant } from "@nyspero/core";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { Hono } from "hono";
import { appointments, BUSY_STATUSES, customers, services } from "../db/schema.ts";
import type { BusinessEnv, Deps } from "../lib/http.ts";

/**
 * Sala de espera del día, en la zona horaria del comercio. Incluye todos los turnos que
 * ocupan horario (BUSY_STATUSES), con los estados de espera y atención ya empezados.
 */
export function waitingRoomRoutes({ db }: Deps) {
  return new Hono<BusinessEnv>().get("/", async (c) => {
    const business = c.get("business");
    const access = c.get("access");
    const day = todayIn(business.timezone);
    const from = new Date(zonedTimeToInstant(day, 0, business.timezone));
    const to = new Date(zonedTimeToInstant(addDays(day, 1), 0, business.timezone));

    const rows = await db
      .select({
        id: appointments.id,
        code: appointments.code,
        startsAt: appointments.startsAt,
        estado: appointments.status,
        checkedInAt: appointments.checkedInAt,
        attendedAt: appointments.attendedAt,
        serviceName: appointments.serviceName,
        serviceId: services.id,
        serviceActualName: services.name,
        customer: {
          id: customers.id,
          shortId: customers.shortId,
          firstName: customers.firstName,
          lastName: customers.lastName,
          email: customers.email,
          phone: customers.phone,
        },
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .where(
        and(
          eq(appointments.businessId, business.id),
          inArray(appointments.status, BUSY_STATUSES),
          gte(appointments.startsAt, from),
          lt(appointments.startsAt, to),
          access.role === "professional"
            ? eq(appointments.resourceId, access.resourceId ?? "")
            : undefined,
        ),
      )
      .orderBy(asc(appointments.startsAt));

    return c.json({
      appointments: rows.map((row) => ({
        id: row.id,
        code: row.code,
        customer: {
          ...row.customer,
          name: `${row.customer.firstName} ${row.customer.lastName}`.trim(),
        },
        service: {
          id: row.serviceId,
          name: row.serviceActualName ?? row.serviceName,
        },
        startsAt: row.startsAt.toISOString(),
        estado: row.estado,
        checkedInAt: row.checkedInAt?.toISOString() ?? null,
        attendedAt: row.attendedAt?.toISOString() ?? null,
      })),
    });
  });
}
