import { addDays, todayIn, weekdayOf, zonedTimeToInstant } from "@nyspero/core";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  APPOINTMENT_STATUSES,
  type Appointment,
  appointments,
  BUSY_STATUSES,
} from "../src/db/schema.ts";
import { newBookingCode } from "../src/lib/codes.ts";
import { addMember, createBusiness, createTestApp, setUpOwner, type TestApp } from "./helpers.ts";

const TZ = "America/Argentina/Buenos_Aires";

/** El próximo sábado, al menos dos días adelante, en hora de Argentina. */
function nextSaturday(): string {
  let date = addDays(todayIn(TZ), 2);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
}

const rowOf = async (app: TestApp, id: string): Promise<Appointment | undefined> =>
  (await app.db.select().from(appointments).where(eq(appointments.id, id)))[0];

async function shop() {
  const app = await createTestApp();
  const owner = await setUpOwner(app);
  const business = await createBusiness(owner, {
    name: "Barbería Sur",
    slug: "barberia-sur",
    timezone: TZ,
    currency: "ARS",
    locale: "es",
    phone: "+54 11 5555 1234",
  });
  const base = `/api/businesses/${business.id}`;
  const service = (
    await owner.post(`${base}/services`, {
      name: "Corte",
      durationMin: 30,
      priceAmount: 15_000,
    })
  ).body.service as { id: string; name: string };
  let localNumber = 30_000_000;
  const book = (time: string, date = nextSaturday(), firstName = "Ana") =>
    app.client().post("/api/public/businesses/barberia-sur/bookings", {
      serviceId: service.id,
      resourceId: null,
      date,
      time,
      customer: {
        firstName,
        lastName: "Pérez",
        phone: `+54 9 11 ${localNumber++}`,
      },
    });
  return { app, owner, business, base, service, book };
}

describe("sala de espera: estados y horarios ocupados", () => {
  it("amplía APPOINTMENT_STATUSES y BUSY_STATUSES no libera los turnos en espera ni en atención", async () => {
    expect(APPOINTMENT_STATUSES).toEqual(
      expect.arrayContaining(["confirmed", "en_espera", "en_atencion"]),
    );
    expect(BUSY_STATUSES).toEqual(
      expect.arrayContaining(["confirmed", "pending_payment", "en_espera", "en_atencion"]),
    );
    expect(BUSY_STATUSES).not.toContain("cancelled");
    expect(BUSY_STATUSES).not.toContain("no_show");
    expect(BUSY_STATUSES).not.toContain("completado");

    const { app, owner, base, book } = await shop();
    const date = nextSaturday();
    const created = await book("09:00", date);
    expect(created.status).toBe(201);
    const id = created.body.appointment.id as string;

    expect((await owner.post(`${base}/appointments/${id}/check-in`, {})).status).toBe(200);
    expect((await rowOf(app, id))?.status).toBe("en_espera");
    // Otro cliente no puede llevarse el mismo horario mientras está en espera.
    const clash = await book("09:00", date, "Bruno");
    expect(clash.status).toBe(409);
    expect(clash.body.error?.code).toBe("slot_taken");

    expect((await owner.post(`${base}/appointments/${id}/start`, {})).status).toBe(200);
    expect((await rowOf(app, id))?.status).toBe("en_atencion");
    const clashAttending = await book("09:00", date, "Bruno");
    expect(clashAttending.status).toBe(409);
    expect(clashAttending.body.error?.code).toBe("slot_taken");
  });

  it("check-in, iniciar atención y finalizar actualizan estado y marcas de tiempo", async () => {
    const { app, owner, base, book } = await shop();
    const date = nextSaturday();
    const created = await book("10:00", date);
    expect(created.status).toBe(201);
    const id = created.body.appointment.id as string;

    const checkIn = await owner.post(`${base}/appointments/${id}/check-in`, {});
    expect(checkIn.status).toBe(200);
    const waiting = await rowOf(app, id);
    expect(waiting?.status).toBe("en_espera");
    expect(waiting?.checkedInAt).toBeInstanceOf(Date);
    expect(waiting?.attendedAt).toBeNull();

    const start = await owner.post(`${base}/appointments/${id}/start`, {});
    expect(start.status).toBe(200);
    const attending = await rowOf(app, id);
    expect(attending?.status).toBe("en_atencion");
    expect(attending?.checkedInAt?.getTime()).toBe(waiting?.checkedInAt?.getTime());
    expect(attending?.attendedAt).toBeInstanceOf(Date);

    const finish = await owner.post(`${base}/appointments/${id}/finish`, {});
    expect(finish.status).toBe(200);
    const finished = await rowOf(app, id);
    expect(finished?.status).toBe("completado");
    expect(BUSY_STATUSES).not.toContain(finished?.status);

    // Terminado ya no ocupa el horario.
    const next = await book("10:00", date, "Bruno");
    expect(next.status).toBe(201);
  });

  it("rechaza transiciones inválidas y no mueve el turno de otro comercio", async () => {
    const { app, owner, base, book } = await shop();
    const created = await book("11:00");
    const id = created.body.appointment.id as string;
    const other = await createBusiness(owner, { name: "Spa Norte", slug: "spa-norte" });

    // Un turno cancelado no puede entrar a la sala de espera ni ser atendido.
    expect((await owner.post(`${base}/appointments/${id}/cancel`, {})).status).toBe(200);
    expect((await owner.post(`${base}/appointments/${id}/check-in`, {})).status).toBe(409);
    expect((await owner.post(`${base}/appointments/${id}/start`, {})).status).toBe(409);
    expect((await owner.post(`${base}/appointments/${id}/finish`, {})).status).toBe(409);
    expect(
      (await owner.post(`/api/businesses/${other.id}/appointments/${id}/check-in`, {})).status,
    ).toBe(404);

    const second = await book("12:00");
    const secondId = second.body.appointment.id as string;
    expect((await owner.post(`${base}/appointments/${secondId}/check-in`, {})).status).toBe(200);
    // Hay que iniciar la atención antes de finalizar.
    expect((await owner.post(`${base}/appointments/${secondId}/finish`, {})).status).toBe(409);
    expect((await owner.post(`${base}/appointments/${secondId}/start`, {})).status).toBe(200);
    expect((await owner.post(`${base}/appointments/${secondId}/finish`, {})).status).toBe(200);
    expect((await rowOf(app, secondId))?.status).toBe("completado");
  });
});

describe("sala de espera: consulta en vivo y permisos", () => {
  it("GET /waiting-room entrega los turnos del día en la zona del negocio con estado y marcas", async () => {
    const { app, owner, base, service, book } = await shop();
    const future = await book("09:00", nextSaturday());
    expect(future.status).toBe(201);
    const futureId = future.body.appointment.id as string;
    const [futureRow] = await app.db
      .select()
      .from(appointments)
      .where(eq(appointments.id, futureId));
    expect(futureRow).toBeTruthy();

    const today = todayIn(TZ);
    const [todayRow] = await app.db
      .insert(appointments)
      .values({
        code: await newBookingCode(app.db),
        businessId: futureRow?.businessId ?? "",
        customerId: futureRow?.customerId ?? "",
        serviceId: service.id,
        startsAt: new Date(zonedTimeToInstant(today, 10 * 60, TZ)),
        endsAt: new Date(zonedTimeToInstant(today, 10 * 60 + 30, TZ)),
        serviceName: service.name,
      })
      .returning();

    const list = await owner.get(`${base}/waiting-room`);
    expect(list.status).toBe(200);
    const items = list.body.appointments as Record<string, unknown>[];
    expect(items.map((item) => item.id)).toEqual([todayRow?.id]);
    expect(items[0]).toMatchObject({
      id: todayRow?.id,
      code: todayRow?.code,
      estado: "confirmed",
      checkedInAt: null,
      attendedAt: null,
    });
    expect(items[0]).toHaveProperty("customer");
    expect(items[0]).toHaveProperty("service");
    expect(items[0]).toHaveProperty("startsAt");

    const checkIn = await owner.post(`${base}/appointments/${todayRow?.id}/check-in`, {});
    expect(checkIn.status).toBe(200);
    const after = (await owner.get(`${base}/waiting-room`)).body.appointments;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: todayRow?.id, estado: "en_espera" });
    expect(after[0].checkedInAt).toBeTruthy();
  });

  it("permite consultar y atender al profesional de su propio turno, pero no hacer check-in", async () => {
    const { app, owner, base, service } = await shop();
    const professional = (
      await owner.post(`${base}/professionals`, {
        name: "Juan",
        serviceIds: [service.id],
      })
    ).body.professional as { id: string };
    expect(
      (
        await owner.post(`${base}/members`, {
          name: "Juan",
          email: "juan@example.com",
          password: "juan-password",
          role: "professional",
          resourceId: professional.id,
        })
      ).status,
    ).toBe(201);
    const staff = app.client();
    expect(
      (
        await staff.post("/api/auth/sign-in/email", {
          email: "juan@example.com",
          password: "juan-password",
        })
      ).status,
    ).toBe(200);
    const created = await staff.post(`${base}/appointments`, {
      serviceId: service.id,
      resourceId: professional.id,
      date: nextSaturday(),
      time: "09:00",
      customer: { firstName: "Ana", lastName: "Pérez", phone: "+54 9 11 30000009" },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.appointment.id as string;

    expect((await staff.get(`${base}/waiting-room`)).status).toBe(200);
    expect((await staff.post(`${base}/appointments/${id}/check-in`, {})).status).toBe(403);
    expect((await owner.post(`${base}/appointments/${id}/check-in`, {})).status).toBe(200);
    expect((await staff.post(`${base}/appointments/${id}/start`, {})).status).toBe(200);
    expect((await staff.post(`${base}/appointments/${id}/finish`, {})).status).toBe(200);
    expect((await rowOf(app, id))?.status).toBe("completado");

    // Un admin de otro comercio no puede leer ni operar esta sala.
    const other = await createBusiness(owner, { name: "Spa Norte", slug: "spa-norte" });
    const outsider = await addMember(app, owner, other.id, "otra@example.com");
    expect((await outsider.get(`${base}/waiting-room`)).status).toBe(404);
    expect((await outsider.post(`${base}/appointments/${id}/check-in`, {})).status).toBe(404);
  });
});
