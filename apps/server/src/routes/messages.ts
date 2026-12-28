import { isDateString } from "@nyspero/core";
import { Hono } from "hono";
import { z } from "zod";
import { APPOINTMENT_STATUSES, MESSAGE_CHANNELS, type MessageSegment } from "../db/schema.ts";
import { apiError, type BusinessEnv, type Deps, parseBody, validateWith } from "../lib/http.ts";
import { createMessages } from "../lib/messages.ts";
import { registerMessageWhatsapp } from "../lib/messages-senders.ts";

const segmentSchema = z
  .object({
    serviceId: z.string().min(1).nullable().optional(),
    from: z.string().refine(isDateString).nullable().optional(),
    to: z.string().refine(isDateString).nullable().optional(),
    status: z.enum(APPOINTMENT_STATUSES).nullable().optional(),
  })
  .refine((segment) => !segment.from || !segment.to || segment.from <= segment.to, "invalid_range");

const templateName = z.string().trim().min(1).max(100).nullable().optional();

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  channel: z.enum(MESSAGE_CHANNELS),
  segment: segmentSchema,
  message: z.string().trim().min(1).max(4000),
  /** Primer paso del asistente: qué se quiere anunciar. */
  reason: z.enum(["special_service", "vacations", "other"]).nullable().optional(),
  scheduledAt: z.string().datetime().nullable().optional(),
  /** Plantilla aprobada del negocio (WHATSAPP_TEMPLATES o GET /channels/whatsapp/templates). */
  template_name: templateName,
  templateName,
  language: z.string().trim().min(2).max(12).nullable().optional(),
});

const optOutSchema = z.object({
  customerId: z.string().min(1),
  optOut: z.boolean(),
});

/** Configuración → Mensajes: campañas por WhatsApp (wa.me o Cloud API) y bajas, sólo admins. */
export function messageRoutes({ db, whatsapp }: Deps) {
  // El sweeper de app.ts se crea antes de montar las rutas: comparte este módulo.
  registerMessageWhatsapp(whatsapp);
  const engine = createMessages({ db, whatsapp });
  const asSegment = (value: z.output<typeof segmentSchema>): MessageSegment => ({
    ...(value.serviceId ? { serviceId: value.serviceId } : {}),
    ...(value.from ? { from: value.from } : {}),
    ...(value.to ? { to: value.to } : {}),
    ...(value.status ? { status: value.status } : {}),
  });

  return (
    new Hono<BusinessEnv>()
      .use(async (c, next) => {
        if (c.get("access").role === "professional") throw apiError(403, "forbidden");
        await next();
      })
      .get("/", async (c) => c.json(await engine.list(c.get("business").id)))

      .post("/preview", async (c) => {
        const input = await parseBody(c, z.object({ segment: segmentSchema }));
        return c.json(await engine.preview(c.get("business").id, asSegment(input.segment)));
      })

      .post("/", async (c) => {
        const input = await parseBody(c, createSchema);
        const result = await engine.create(c.get("business").id, {
          ...input,
          templateName: input.template_name ?? input.templateName,
          segment: asSegment(input.segment),
        });
        return c.json(result, 201);
      })

      .get("/:id/deliveries", async (c) =>
        c.json(await engine.deliveries(c.get("business").id, c.req.param("id"))),
      )

      .post("/:id/cancel", async (c) =>
        c.json(await engine.cancel(c.get("business").id, c.req.param("id"))),
      )

      .post("/opt-out", async (c) => {
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body !== "object") throw apiError(400, "invalid_json");
        const input = validateWith(optOutSchema, {
          customerId: body.customerId,
          optOut: body.optOut ?? body.opt_out,
        });
        return c.json(await engine.optOut(input.customerId, input.optOut));
      })

      /** Dispara un tick del sweeper de campañas (admin); `wa.me` nunca envía. */
      .post("/deliver-due", async (c) => {
        const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown> | null;
        const limit =
          typeof body?.limit === "number" && Number.isInteger(body.limit) && body.limit > 0
            ? Math.min(body.limit, 100)
            : 25;
        return c.json({ sent: await engine.deliverDue(Date.now(), limit) });
      })
  );
}
