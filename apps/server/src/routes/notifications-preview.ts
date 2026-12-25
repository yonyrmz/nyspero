import { isDateString, isTimeString, parseTime, zonedTimeToInstant } from "@nyspero/core";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { googleCalendarFeatureEnabled } from "../config.ts";
import { appointments, BUSY_STATUSES, type Business, customers, services } from "../db/schema.ts";
import { apiError, type BusinessEnv, type Deps, parseBody } from "../lib/http.ts";
import { activeBusinessOrigin, type WaMeDetails, waMeText, waMeUrl } from "../lib/wa-me.ts";

const testEmailSchema = z.object({
  /** Destino del correo de prueba; por defecto el correo del admin que lo pide. */
  to: z.email().optional(),
});

/**
 * Vista previa real de las integraciones de un comercio: link wa.me con el host activo del
 * tenant, si hay proveedor de email configurado y si Google Calendar está habilitado.
 */
export function notificationsPreviewRoutes({ db, config, email, subscriptions }: Deps) {
  const previewOrigin = (business: Business, requestOrigin: string | null) =>
    activeBusinessOrigin(db, config, business, requestOrigin);

  /** El próximo turno con teléfono, para prellenar el link con datos reales. */
  const nextAppointment = async (businessId: string) => {
    const [row] = await db
      .select({
        startsAt: appointments.startsAt,
        serviceName: appointments.serviceName,
        code: appointments.code,
        phone: customers.phone,
        firstName: customers.firstName,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .where(
        and(
          eq(appointments.businessId, businessId),
          inArray(appointments.status, BUSY_STATUSES),
          gte(appointments.startsAt, new Date()),
        ),
      )
      .orderBy(asc(appointments.startsAt))
      .limit(1);
    return row ?? null;
  };

  /** Datos concretos del turno a previsualizar: parámetros explícitos o el próximo turno. */
  const waMeDetails = async (
    business: Business,
    requestOrigin: string | null,
    query: Record<string, string>,
  ): Promise<WaMeDetails> => {
    const origin = await previewOrigin(business, requestOrigin);
    const { serviceId, date, time } = query;
    const next = serviceId || date || time ? null : await nextAppointment(business.id);
    let serviceName = next?.serviceName ?? null;
    let startsAt: Date | null = next?.startsAt ?? null;
    if (serviceId && isDateString(date ?? "") && isTimeString(time ?? "")) {
      const [service] = await db
        .select({ name: services.name })
        .from(services)
        .where(and(eq(services.id, serviceId), eq(services.businessId, business.id)))
        .limit(1);
      serviceName = service?.name ?? serviceName;
      startsAt = new Date(
        zonedTimeToInstant(date as string, parseTime(time as string), business.timezone),
      );
    }
    return {
      business,
      origin,
      phone: next?.phone ?? business.phone,
      customerName: next?.firstName ?? null,
      serviceName,
      startsAt,
      code: next?.code ?? null,
    };
  };

  return (
    new Hono<BusinessEnv>()
      .get("/", async (c) => {
        const business = c.get("business");
        const details = await waMeDetails(
          business,
          c.get("hostBusiness")?.id === business.id ? c.get("requestOrigin") : null,
          c.req.query(),
        );
        const waMeUrlValue = waMeUrl(details);
        const [emailSender, subscription] = await Promise.all([
          email.sender(),
          subscriptions.subscriptionState(business),
        ]);
        return c.json({
          waMeUrl: waMeUrlValue,
          waMeText: waMeText(details),
          origin: details.origin,
          emailConfigured: emailSender !== null,
          emailProvider: emailSender?.provider ?? emailSender?.source ?? null,
          googleEnabled:
            googleCalendarFeatureEnabled(config) &&
            config.google !== null &&
            subscription.plan.googleCalendar,
        });
      })

      /**Envía un correo de prueba de verdad; sin proveedor configurado, 503 sin fingir envío. */
      .post("/", async (c) => {
        const business = c.get("business");
        const sender = await email.sender();
        if (!sender) throw apiError(503, "email_not_configured");
        const input = await parseBody(c, testEmailSchema);
        const to = input.to ?? c.get("user")?.email;
        if (!to) throw apiError(400, "validation_failed", { to: "required" });
        const origin = await previewOrigin(
          business,
          c.get("hostBusiness")?.id === business.id ? c.get("requestOrigin") : null,
        );
        const result = await email.send(sender, {
          to,
          fromName: business.name,
          replyTo: business.email,
          subject: `Prueba de notificaciones de ${business.name}`,
          body: [
            `Este es un correo de prueba de ${business.name}.`,
            `Si lo recibiste, las notificaciones por email están funcionando.`,
            `Tu página: ${origin}`,
          ].join("\n\n"),
        });
        return c.json(
          { ok: result.ok, error: result.error, status: result.status, to },
          result.ok ? 200 : 502,
        );
      })
  );
}
