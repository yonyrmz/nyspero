import {
  type BookingRules,
  type ResourceSchedule,
  type ServiceTiming,
  type Slot,
  slotsBetween,
  slotsForDate,
  zonedTimeToInstant,
} from "@nyspero/core";
import { describe, expect, it } from "vitest";

const TZ = "America/Bogota";
const rules: BookingRules = {
  timeZone: TZ,
  slotIntervalMin: 30,
  minNoticeMin: 0,
  maxAdvanceDays: 60,
};

// Lunes 2026-10-19, 07:00 en Bogotá.
const NOW = zonedTimeToInstant("2026-10-19", 7 * 60, TZ);
const MONDAY = "2026-10-19";
const TUESDAY = "2026-10-20";
const WEDNESDAY = "2026-10-21";
const THURSDAY = "2026-10-22";
const SATURDAY = "2026-10-24";
const SUNDAY = "2026-10-25";

const FULL_DAY = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00"];
const FROM_10 = ["10:00", "10:30", "11:00", "11:30", "12:00"];
const FROM_11 = ["11:00", "11:30", "12:00"];

/** Opciones del servicio según el contrato F8: ISO 1=lunes .. 7=domingo, horas de anticipación. */
type ServiceOptions = {
  availableWeekdays?: number[] | null;
  minLeadHours?: number | null;
};

const service: ServiceTiming = { durationMin: 60 };

/** Horario de 09:00 a 13:00 todos los días, para aislar el filtro del servicio. */
function everyDay(): ResourceSchedule[] {
  return [
    {
      resourceId: null,
      hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        start: "09:00",
        end: "13:00",
      })),
      closedDates: new Set(),
      busy: [],
    },
  ];
}

/**
 * El contrato F8 fija los nombres availableWeekdays y minLeadHours pero no el lugar de la
 * firma donde A2 los recibe. Los tests los pasan en el timing (el servicio), en las reglas y
 * como argumento opcional adicional: cualquier implementación que respete el contrato pasa.
 */
const callSlotsForDate = (
  date: string,
  timing: ServiceTiming,
  schedules: readonly ResourceSchedule[],
  bookingRules: BookingRules,
  now: number,
  options: ServiceOptions = {},
): Slot[] => {
  const fn = slotsForDate as unknown as (...args: unknown[]) => Slot[];
  return fn(
    date,
    { ...timing, ...options },
    schedules,
    { ...bookingRules, ...options },
    now,
    options,
  );
};

const callSlotsBetween = (
  from: string,
  to: string,
  timing: ServiceTiming,
  schedules: readonly ResourceSchedule[],
  bookingRules: BookingRules,
  now: number,
  options: ServiceOptions = {},
): Record<string, Slot[]> => {
  const fn = slotsBetween as unknown as (...args: unknown[]) => Record<string, Slot[]>;
  return fn(
    from,
    to,
    { ...timing, ...options },
    schedules,
    { ...bookingRules, ...options },
    now,
    options,
  );
};

const timesOf = (slots: readonly Slot[]) => slots.map((slot) => slot.time);

describe("disponibilidad por servicio: días hábiles y anticipación mínima", () => {
  it("respeta availableWeekdays con weekdays ISO (1=lunes .. 7=domingo)", () => {
    const options: ServiceOptions = { availableWeekdays: [1, 6, 7] };

    // Lunes (ISO 1), sábado (ISO 6) y domingo (ISO 7) están habilitados.
    expect(timesOf(callSlotsForDate(MONDAY, service, everyDay(), rules, NOW, options))).toEqual(
      FULL_DAY,
    );
    expect(timesOf(callSlotsForDate(SATURDAY, service, everyDay(), rules, NOW, options))).toEqual(
      FULL_DAY,
    );
    expect(timesOf(callSlotsForDate(SUNDAY, service, everyDay(), rules, NOW, options))).toEqual(
      FULL_DAY,
    );

    // Martes (ISO 2) y miércoles (ISO 3) no se ofrecen aunque haya horarios abiertos.
    expect(callSlotsForDate(TUESDAY, service, everyDay(), rules, NOW, options)).toEqual([]);
    expect(callSlotsForDate(WEDNESDAY, service, everyDay(), rules, NOW, options)).toEqual([]);
  });

  it("excluye los horarios anteriores a now + minLeadHours", () => {
    // Ahora son las 07:00 del lunes: con 4 h de anticipación, el primer turno es 11:00.
    const options: ServiceOptions = { minLeadHours: 4 };
    expect(timesOf(callSlotsForDate(MONDAY, service, everyDay(), rules, NOW, options))).toEqual(
      FROM_11,
    );

    // Al día siguiente toda la jornada cumple la anticipación.
    expect(timesOf(callSlotsForDate(TUESDAY, service, everyDay(), rules, NOW, options))).toEqual(
      FULL_DAY,
    );

    // Un día con menos horas disponibles que la anticipación queda sin turnos.
    const late: ResourceSchedule[] = [
      {
        resourceId: null,
        hours: [{ weekday: 1, start: "09:00", end: "11:00" }],
        closedDates: new Set(),
        busy: [],
      },
    ];
    expect(callSlotsForDate(MONDAY, service, late, rules, NOW, { minLeadHours: 6 })).toEqual([]);
  });

  it("mantiene compatibilidad con llamadas sin availableWeekdays ni minLeadHours", () => {
    expect(timesOf(slotsForDate(MONDAY, service, everyDay(), rules, NOW))).toEqual(FULL_DAY);
    expect(timesOf(slotsForDate(TUESDAY, service, everyDay(), rules, NOW))).toEqual(FULL_DAY);
    expect(
      timesOf(
        callSlotsForDate(MONDAY, service, everyDay(), rules, NOW, {
          availableWeekdays: null,
          minLeadHours: null,
        }),
      ),
    ).toEqual(FULL_DAY);
    expect(
      timesOf(
        callSlotsForDate(MONDAY, service, everyDay(), rules, NOW, {
          availableWeekdays: [1],
          minLeadHours: 0,
        }),
      ),
    ).toEqual(FULL_DAY);
  });

  it("filtra fechas y horarios en slotsBetween combinando ambas restricciones", () => {
    // Depilación láser: solo martes, jueves y sábado (ISO 2, 4, 6), con 24 h de anticipación.
    const options: ServiceOptions = { availableWeekdays: [2, 4, 6], minLeadHours: 24 };
    const result = callSlotsBetween(MONDAY, SUNDAY, service, everyDay(), rules, NOW, options);

    // El martes 20 a las 09:00 está a 26 h de NOW, así que entra completo.
    expect(Object.keys(result)).toEqual([TUESDAY, THURSDAY, SATURDAY]);
    expect(timesOf(result[TUESDAY] ?? [])).toEqual(FULL_DAY);
    expect(timesOf(result[THURSDAY] ?? [])).toEqual(FULL_DAY);
    expect(timesOf(result[SATURDAY] ?? [])).toEqual(FULL_DAY);

    // Sin restricciones, el lunes también ofrece horarios (compatibilidad).
    expect(
      Object.keys(callSlotsBetween(MONDAY, SUNDAY, service, everyDay(), rules, NOW)),
    ).toContain(MONDAY);
  });

  it("aplica minLeadHours también al primer día del rango en slotsBetween", () => {
    const options: ServiceOptions = { minLeadHours: 3 };
    const result = callSlotsBetween(MONDAY, TUESDAY, service, everyDay(), rules, NOW, options);
    expect(timesOf(result[MONDAY] ?? [])).toEqual(FROM_10);
    expect(timesOf(result[TUESDAY] ?? [])).toEqual(FULL_DAY);
  });
});
