import { z } from "zod";
import { hoursProblem, MAX_HIDDEN_PERCENT } from "./availability.ts";
import { EMAIL_PORTS, EMAIL_PROVIDER_IDS, EMAIL_TEMPLATE_NAMES } from "./email.ts";
import { SERVICE_PAYMENT_MODES } from "./payments.ts";
import { normalizePhone } from "./phone.ts";
import { checkSlug } from "./slug.ts";
import { SMS_TEMPLATE_NAMES } from "./sms.ts";
import { addDays, isDateString, isTimeString } from "./time.ts";

export const LOCALES = ["es", "en"] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * Currencies a business can price in: the active ISO 4217 codes.
 */
export const CURRENCIES = [
  "AED",
  "AFN",
  "ALL",
  "AMD",
  "ANG",
  "AOA",
  "ARS",
  "AUD",
  "AWG",
  "AZN",
  "BAM",
  "BBD",
  "BDT",
  "BGN",
  "BHD",
  "BIF",
  "BMD",
  "BND",
  "BOB",
  "BRL",
  "BSD",
  "BTN",
  "BWP",
  "BYN",
  "BZD",
  "CAD",
  "CDF",
  "CHF",
  "CLP",
  "CNY",
  "COP",
  "CRC",
  "CUP",
  "CVE",
  "CZK",
  "DJF",
  "DKK",
  "DOP",
  "DZD",
  "EGP",
  "ERN",
  "ETB",
  "EUR",
  "FJD",
  "FKP",
  "GBP",
  "GEL",
  "GHS",
  "GIP",
  "GMD",
  "GNF",
  "GTQ",
  "GYD",
  "HKD",
  "HNL",
  "HTG",
  "HUF",
  "IDR",
  "ILS",
  "INR",
  "IQD",
  "IRR",
  "ISK",
  "JMD",
  "JOD",
  "JPY",
  "KES",
  "KGS",
  "KHR",
  "KMF",
  "KPW",
  "KRW",
  "KWD",
  "KYD",
  "KZT",
  "LAK",
  "LBP",
  "LKR",
  "LRD",
  "LSL",
  "LYD",
  "MAD",
  "MDL",
  "MGA",
  "MKD",
  "MMK",
  "MNT",
  "MOP",
  "MRU",
  "MUR",
  "MVR",
  "MWK",
  "MXN",
  "MYR",
  "MZN",
  "NAD",
  "NGN",
  "NIO",
  "NOK",
  "NPR",
  "NZD",
  "OMR",
  "PAB",
  "PEN",
  "PGK",
  "PHP",
  "PKR",
  "PLN",
  "PYG",
  "QAR",
  "RON",
  "RSD",
  "RUB",
  "RWF",
  "SAR",
  "SBD",
  "SCR",
  "SDG",
  "SEK",
  "SGD",
  "SHP",
  "SLE",
  "SOS",
  "SRD",
  "SSP",
  "STN",
  "SVC",
  "SYP",
  "SZL",
  "THB",
  "TJS",
  "TMT",
  "TND",
  "TOP",
  "TRY",
  "TTD",
  "TWD",
  "TZS",
  "UAH",
  "UGX",
  "USD",
  "UYU",
  "UZS",
  "VES",
  "VND",
  "VUV",
  "WST",
  "XAF",
  "XCD",
  "XOF",
  "XPF",
  "YER",
  "ZAR",
  "ZMW",
] as const;

/** For new passwords only: signing in still accepts the ones set before it was raised. */
export const PASSWORD_MIN_LENGTH = 10;

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

const email = z.string().trim().toLowerCase().pipe(z.email());
const password = z.string().min(PASSWORD_MIN_LENGTH).max(128);
/** Words that stay lowercase inside a name: "María de la Cruz". */
const NAME_PARTICLES = new Set(["de", "del", "la", "las", "los", "y", "da", "das", "do", "dos"]);

/**
 * "  ana   maría " → "Ana María", "JUAN DE LA CRUZ" → "Juan de la Cruz". Only names typed all
 * in lower or upper case get capitalized; "McDonald" or "DeLuca" stay as typed.
 */
export function tidyName(value: string): string {
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (collapsed !== collapsed.toLowerCase() && collapsed !== collapsed.toUpperCase()) {
    return collapsed;
  }
  return collapsed
    .toLowerCase()
    .split(" ")
    .map((word, index) =>
      index > 0 && NAME_PARTICLES.has(word)
        ? word
        : word.replace(/(^|[-'’])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase()),
    )
    .join(" ");
}

const personName = z.string().transform(tidyName).pipe(z.string().min(1).max(100));
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

/** Most appointments a day: a count, or null for no limit. */
const dailyLimit = z.number().int().min(1).max(200).nullable().optional();

/** Minutes kept free before or after a service: up to four hours. */
const margin = z.number().int().min(0).max(240).optional();

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((slug, ctx) => {
    const problem = checkSlug(slug);
    if (problem) ctx.addIssue({ code: "custom", message: `slug_${problem}` });
  });

export const setupSchema = z.object({ name: personName, email, password });
export type SetupInput = z.infer<typeof setupSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1) });
export type LoginInput = z.infer<typeof loginSchema>;

const businessCoreSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: slugSchema,
  timezone: z.string().refine(isValidTimeZone, "invalid_timezone"),
  currency: z.enum(CURRENCIES),
  locale: z.enum(LOCALES),
});

export const businessCreateSchema = businessCoreSchema.extend({
  timezone: businessCoreSchema.shape.timezone.default("America/Argentina/Buenos_Aires"),
  currency: businessCoreSchema.shape.currency.default("ARS"),
  locale: businessCoreSchema.shape.locale.default("es"),
});
export type BusinessCreateInput = z.infer<typeof businessCreateSchema>;

/** A sample business takes its region and language from whoever asks; the rest is made up. */
export const sampleBusinessSchema = businessCreateSchema.pick({
  timezone: true,
  currency: true,
  locale: true,
});
export type SampleBusinessInput = z.infer<typeof sampleBusinessSchema>;

/** "#0F766E" → "#0f766e". Only 6-digit hex, so colours can be mixed and compared. */
const hexColor = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => /^#[0-9a-f]{6}$/.test(value), "invalid_color");

/**
 * Looks for the booking page background: a soft brand glow, colourful aurora, the cover
 * photo blurred, plain light grey, or dark.
 */
export const PAGE_THEMES = ["soft", "plain", "cover", "dark", "aurora"] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];

/** Cómo llegan los avisos de WhatsApp: link wa.me por defecto, o Cloud API. */
export const WHATSAPP_MODES = ["wa_me", "cloud_api"] as const;
export type WhatsappMode = (typeof WHATSAPP_MODES)[number];

export const SLOT_INTERVALS = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const;

// --- Booking form -------------------------------------------------------------

/** Whether the booking page asks for a field, and whether it must be filled in. */
export const FIELD_RULES = ["required", "optional", "hidden"] as const;
export type FieldRule = (typeof FIELD_RULES)[number];

export const QUESTION_TYPES = ["text", "textarea", "select"] as const;
export const MAX_QUESTIONS = 10;

/** An extra question the business adds to the booking form ("¿Es tu primera vez?"). */
export const bookingQuestionSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    label: z.string().trim().min(1).max(80),
    type: z.enum(QUESTION_TYPES),
    required: z.boolean(),
    options: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  })
  .refine((question) => question.type !== "select" || question.options.length >= 2, {
    message: "options_required",
    path: ["options"],
  });
export type BookingQuestion = z.infer<typeof bookingQuestionSchema>;

/** Details about the customer the booking form can also ask for; left out unless chosen. */
export const EXTRA_CUSTOMER_FIELDS = ["birthDate", "document", "gender"] as const;
export type ExtraCustomerField = (typeof EXTRA_CUSTOMER_FIELDS)[number];

/** El teléfono es siempre obligatorio: es el canal de avisos por WhatsApp. */
export const bookingFormSchema = z.object({
  phone: z.literal("required").default("required"),
  email: z.enum(FIELD_RULES),
  birthDate: z.enum(FIELD_RULES).default("hidden"),
  document: z.enum(FIELD_RULES).default("hidden"),
  gender: z.enum(FIELD_RULES).default("hidden"),
  questions: z.array(bookingQuestionSchema).max(MAX_QUESTIONS),
});
export type BookingForm = z.infer<typeof bookingFormSchema>;

/** New businesses ask for a mobile number; email is up to the customer (formal use). */
export const DEFAULT_BOOKING_FORM: BookingForm = {
  phone: "required",
  email: "optional",
  birthDate: "hidden",
  document: "hidden",
  gender: "hidden",
  questions: [],
};

export const businessUpdateSchema = businessCoreSchema.partial().extend({
  description: optionalText(1000),
  phone: optionalText(40),
  email: z
    .union([email, z.literal("")])
    .transform((value) => value || null)
    .nullable()
    .optional(),
  address: optionalText(200),
  slotIntervalMin: z
    .number()
    .int()
    .refine((value) => (SLOT_INTERVALS as readonly number[]).includes(value), "invalid_value")
    .optional(),
  minNoticeMin: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 30)
    .optional(),
  maxAdvanceDays: z.number().int().min(1).max(365).optional(),
  /** Of the free times, how many the booking page hides (percent) to look busier. */
  hiddenSlotsPercent: z.number().int().min(0).max(MAX_HIDDEN_PERCENT).optional(),
  /** Most appointments a day per professional on the booking page; null: no limit. */
  maxDailyAppointments: dailyLimit,
  closedOnHolidays: z.boolean().optional(),
  /** Minutes before an appointment that customers can still change it; null: never. */
  customerChangeNoticeMin: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 14)
    .nullable()
    .optional(),
  /** Booking page accent; null goes back to Nyspero's. */
  brandColor: hexColor.nullable().optional(),
  pageTheme: z.enum(PAGE_THEMES).optional(),
  whatsappMode: z.enum(WHATSAPP_MODES).optional(),
  bookingForm: bookingFormSchema.optional(),
});
export type BusinessUpdateInput = z.infer<typeof businessUpdateSchema>;

// --- Catalog --------------------------------------------------------------

/**
 * Where a service happens: at one of the business's locations, or on a video call that
 * the professional's connected calendar creates when it's booked.
 */
export const SERVICE_MODES = ["in_person", "online"] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];

export const serviceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: optionalText(1000),
  /** Groups the booking page's menu ("Cortes", "Barba"…). */
  category: optionalText(60),
  durationMin: z.number().int().min(5).max(600),
  /** Minor currency units (cents). Null means "ask at the business". */
  /** Always shown on the booking page; 0 for free services. */
  priceAmount: z.number().int().min(0).max(1e12),
  /** What the booking page asks for online, once the business takes payments there. */
  paymentMode: z.enum(SERVICE_PAYMENT_MODES).optional(),
  /** With `paymentMode` "deposit": how much, in minor units. */
  depositAmount: z.number().int().min(0).max(1e12).nullable().optional(),
  mode: z.enum(SERVICE_MODES).optional(),
  /** Minutes the professional keeps free before and after it. */
  bufferBeforeMin: margin,
  bufferAfterMin: margin,
  /** ISO weekdays (1 = Monday .. 7 = Sunday) when this service can be done; null: every day. */
  availableWeekdays: z.array(z.number().int().min(1).max(7)).max(7).nullable().optional(),
  /** Hours in advance this service needs; null or 0: no extra lead time. */
  minLeadHours: z.number().int().min(0).nullable().optional(),
  /** On the main booking page; otherwise only through the booking links that offer it. */
  listed: z.boolean().optional(),
  active: z.boolean().default(true),
  /** Where it is offered. Left out when creating: every location. */
  locationIds: z.array(z.string().min(1)).max(200).optional(),
});
export type ServiceInput = z.infer<typeof serviceSchema>;

export const professionalSchema = z.object({
  name: z.string().trim().min(1).max(120),
  active: z.boolean().default(true),
  serviceIds: z.array(z.string().min(1)).max(500),
  /** Where they work. Left out when creating: every location. */
  locationIds: z.array(z.string().min(1)).max(200).optional(),
  /** What they earn of each service and each product they sell, in percent. */
  serviceCommission: z.number().min(0).max(100).default(0),
  productCommission: z.number().min(0).max(100).default(0),
  /** Most appointments a day on the booking page; null: the business's limit. */
  maxDailyAppointments: dailyLimit,
});
export type ProfessionalInput = z.infer<typeof professionalSchema>;

/**
 * Another way into the same agenda: `/<business>/<slug>`, with its own name and description,
 * offering some of the business's services. Availability is the professionals' own, so a
 * booking through any link takes that time everywhere.
 */
export const bookingLinkSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: slugSchema,
  description: optionalText(500),
  serviceIds: z.array(z.string().min(1)).min(1).max(200),
  active: z.boolean().default(true),
});
export type BookingLinkInput = z.infer<typeof bookingLinkSchema>;

/** A location of the business, with the services it offers and the people who work there. */
export const locationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  address: optionalText(300),
  phone: optionalText(40),
  active: z.boolean().default(true),
  serviceIds: z.array(z.string().min(1)).max(500),
  resourceIds: z.array(z.string().min(1)).max(500),
});
export type LocationInput = z.infer<typeof locationSchema>;

// --- Opening hours ---------------------------------------------------------

const timeOfDay = z.string().refine(isTimeString, "invalid_time");
const calendarDate = z.string().refine(isDateString, "invalid_date");

export const weeklyRangeSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  start: timeOfDay,
  end: timeOfDay,
});

/**
 * Replaces the weekly hours of a location (`resourceId: null`) or of one professional at
 * that location. An empty list for a professional means "use the location's hours".
 * Without `locationId`, the business's first location.
 */
export const weeklyHoursSchema = z.object({
  locationId: z.string().min(1).optional(),
  resourceId: z.string().min(1).nullable(),
  hours: z
    .array(weeklyRangeSchema)
    .max(100)
    .superRefine((hours, ctx) => {
      const problem = hoursProblem(hours);
      if (problem) ctx.addIssue({ code: "custom", message: `hours_${problem}` });
    }),
});
export type WeeklyHoursInput = z.infer<typeof weeklyHoursSchema>;

export const holidayDecisionSchema = z.object({ closed: z.boolean() });

/** Longest closure in one go: a year. */
export const MAX_CLOSURE_DAYS = 366;

/**
 * Days without bookings, from `date` to `endDate` (inclusive; one day when left out), for
 * one professional wherever they work, or else one location (`locationId`) or every
 * location (both null).
 */
export const closureSchema = z
  .object({
    date: calendarDate,
    endDate: calendarDate.optional(),
    locationId: z.string().min(1).nullable().default(null),
    resourceId: z.string().min(1).nullable(),
    note: optionalText(120),
  })
  .transform((closure) => ({ ...closure, endDate: closure.endDate ?? closure.date }))
  .refine((closure) => closure.endDate >= closure.date, {
    message: "end_before_start",
    path: ["endDate"],
  })
  .refine((closure) => addDays(closure.date, MAX_CLOSURE_DAYS - 1) >= closure.endDate, {
    message: "too_long",
    path: ["endDate"],
  });
export type ClosureInput = z.infer<typeof closureSchema>;

// --- Public booking ---------------------------------------------------------

/**
 * A phone number written any common way, stored as E.164 ("+541123456789"); empty is null.
 * `defaultCountry` reads numbers typed without a country code.
 */
const phoneField = (defaultCountry?: string | null) =>
  z
    .string()
    .nullish()
    .transform((value, ctx) => {
      const text = value?.trim() ?? "";
      if (!text) return null;
      const normalized = normalizePhone(text, defaultCountry ?? undefined);
      if (!normalized) {
        ctx.addIssue({ code: "custom", message: "invalid_phone" });
        return z.NEVER;
      }
      return normalized;
    });
const optionalPhone = phoneField();

/** Trimmed and lowercased; empty is null. */
const optionalEmail = z
  .string()
  .nullish()
  .transform((value, ctx) => {
    const text = value?.trim().toLowerCase() ?? "";
    if (!text) return null;
    if (!z.email().safeParse(text).success) {
      ctx.addIssue({ code: "custom", message: "invalid_format" });
      return z.NEVER;
    }
    return text;
  });

/** At least one way to reach the customer, so they can be told apart and contacted. */
function requireContact(
  customer: { phone?: string | null; email?: string | null },
  ctx: z.RefinementCtx,
) {
  if (!customer.phone && !customer.email) {
    ctx.addIssue({ code: "custom", message: "contact_required", path: ["phone"] });
  }
}

export const GENDERS = ["female", "male", "other"] as const;
export type Gender = (typeof GENDERS)[number];

/** A birth date between 1900 and today; empty is no date. */
const optionalBirthDate = z
  .union([calendarDate, z.literal("")])
  .refine(
    (value) => !value || (value >= "1900-01-01" && value <= new Date().toISOString().slice(0, 10)),
    "invalid_date",
  )
  .transform((value) => value || null)
  .nullable()
  .optional();

const optionalGender = z
  .union([z.enum(GENDERS), z.literal("")])
  .transform((value) => value || null)
  .nullable()
  .optional();

/** An ID number as the customer writes it ("1.020.304.050", "AB123456"). */
const optionalDocument = optionalText(40);

const customerFields = z.object({
  firstName: personName,
  lastName: personName,
  phone: optionalPhone,
  email: optionalEmail,
  birthDate: optionalBirthDate,
  document: optionalDocument,
  gender: optionalGender,
  /** Private notes for the business, never shown to the customer. */
  notes: optionalText(1000),
});

/** A customer as the business adds them by hand. */
export const customerAdminSchema = customerFields.superRefine(requireContact);
export type CustomerAdminInput = z.input<typeof customerAdminSchema>;
/** Edits send only what changed; the server checks a contact is left. */
export const customerPatchSchema = customerFields.partial();

/** Most customers in one import. */
export const MAX_IMPORT_ROWS = 5000;

/**
 * Customers from a spreadsheet, as the file has them; each row is checked on the server
 * with `importedCustomerSchema`. `apply: false` only previews what would happen.
 */
export const customerImportSchema = z.object({
  rows: z
    .array(
      z.object({
        firstName: z.string().max(200).default(""),
        lastName: z.string().max(200).default(""),
        phone: z.string().max(60).default(""),
        email: z.string().max(200).default(""),
        notes: z.string().max(2000).default(""),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_ROWS),
  /** Customers already there (same mobile, or else email) get the file's details. */
  update: z.boolean().default(true),
  apply: z.boolean().default(false),
});
export type CustomerImportInput = z.input<typeof customerImportSchema>;

/**
 * One imported row: a first name and a way to reach them; lists often have no last name.
 * Numbers without a country code are read as the business's country.
 */
export function importedCustomerSchema(country?: string | null) {
  return z
    .object({
      firstName: personName,
      lastName: z.string().transform(tidyName).pipe(z.string().max(100)),
      phone: phoneField(country),
      email: optionalEmail,
      notes: optionalText(1000),
    })
    .superRefine(requireContact);
}

/**
 * An appointment the business books itself: an existing customer, or a new one's details
 * (matched by phone or email like online bookings).
 */
export const staffBookingSchema = z
  .object({
    /** Needed when the business has more than one active location. */
    locationId: z.string().min(1).optional(),
    serviceId: z.string().min(1),
    /** A professional, or null for whoever is free. */
    resourceId: z.string().min(1).nullable(),
    date: calendarDate,
    time: timeOfDay,
    customerId: z.string().min(1).optional(),
    customer: customerFields.omit({ notes: true }).superRefine(requireContact).optional(),
  })
  .refine((booking) => booking.customerId || booking.customer, {
    message: "required",
    path: ["customerId"],
  });
export type StaffBookingInput = z.input<typeof staffBookingSchema>;

/** An answer, kept with the appointment together with the question as it was asked. */
export type BookingAnswer = { id: string; label: string; value: string };

function contactField(
  rule: FieldRule,
  field: ReturnType<typeof phoneField> | typeof optionalEmail,
) {
  if (rule === "hidden") return z.unknown().transform((): string | null => null);
  if (rule === "optional") return field;
  return field.superRefine((value, ctx) => {
    if (value === null) ctx.addIssue({ code: "custom", message: "required" });
  });
}

/**
 * A detail the form may ask for: dropped when it isn't asked (or for forms saved before it
 * existed), and required when the business says so.
 */
function askedField<T>(rule: FieldRule | undefined, field: z.ZodType<T | null | undefined>) {
  if (!rule || rule === "hidden") {
    return z
      .unknown()
      .optional()
      .transform((): T | null => null);
  }
  const value = field.transform((given) => given ?? null);
  if (rule === "optional") return value;
  return value.superRefine((given, ctx) => {
    if (given === null) ctx.addIssue({ code: "custom", message: "required" });
  });
}

/**
 * The customer details and answers a booking needs, following the business's form. Used
 * by the booking page and the server, so both apply the same rules.
 */
export function bookingDetailsSchema(
  // Forms saved before phone became mandatory may still say optional/hidden: ignored here.
  form: Omit<z.input<typeof bookingFormSchema>, "phone"> & { phone?: FieldRule },
  country?: string | null,
) {
  return z.object({
    customer: z.object({
      firstName: personName,
      lastName: personName,
      // Every booking needs a WhatsApp number, whatever the business's form says.
      phone: contactField("required", phoneField(country)),
      email: contactField(form.email, optionalEmail),
      birthDate: askedField(form.birthDate, optionalBirthDate),
      document: askedField(form.document, optionalDocument),
      gender: askedField(form.gender, optionalGender),
    }),
    answers: z
      .record(z.string(), z.string().max(1000))
      .nullish()
      .transform((raw, ctx) => {
        const answers: BookingAnswer[] = [];
        for (const question of form.questions) {
          const value = (raw?.[question.id] ?? "").trim();
          if (!value) {
            if (question.required) {
              ctx.addIssue({ code: "custom", message: "required", path: [question.id] });
            }
          } else if (question.type === "select" && !(question.options ?? []).includes(value)) {
            ctx.addIssue({ code: "custom", message: "invalid_value", path: [question.id] });
          } else {
            answers.push({ id: question.id, label: question.label, value });
          }
        }
        return answers;
      }),
  });
}
export type BookingDetails = z.output<ReturnType<typeof bookingDetailsSchema>>;

export const bookingSchema = z.object({
  /** The booking link it's made through (its slug); left out: the main booking page. */
  link: z.string().trim().toLowerCase().max(60).optional(),
  /** Needed when the business has more than one active location. */
  locationId: z.string().min(1).optional(),
  serviceId: z.string().min(1),
  /** A professional, or null for "anyone available" (or a business without professionals). */
  resourceId: z.string().min(1).nullable(),
  date: calendarDate,
  time: timeOfDay,
  /** Checked against the business's form with `bookingDetailsSchema`. */
  customer: z.object({
    firstName: z.string(),
    lastName: z.string(),
    phone: z.string().nullish(),
    email: z.string().nullish(),
    birthDate: z.string().nullish(),
    document: z.string().nullish(),
    gender: z.string().nullish(),
  }),
  answers: z.record(z.string(), z.string()).nullish(),
  /** A discount code the customer typed. */
  giftCode: z.string().max(40).optional(),
  /** On a service where paying online is optional: they chose to pay now. */
  payNow: z.boolean().optional(),
  /** Honeypot: hidden from people, filled in by bots. Must stay empty. */
  website: z.string().max(0).optional(),
  /** Solved anti-bot puzzle (ALTCHA payload, base64 JSON), one per booking. */
  proof: z.string().max(8_000).optional(),
});
export type BookingInput = z.infer<typeof bookingSchema>;

export const grantAccessSchema = z.object({ email });

/** A business's own Mercado Pago account, connected with its access token. */
export const paymentConnectionSchema = z.object({
  accessToken: z.string().trim().min(10).max(300),
});
export type PaymentConnectionInput = z.infer<typeof paymentConnectionSchema>;

/**
 * Access keys for a business's MCP server. "agent" is for bots that talk to customers:
 * catalog, availability, booking, and changes only with the booking code and the
 * customer's phone or email. "admin" can do what an admin does in the panel.
 */
export const API_KEY_KINDS = ["agent", "admin"] as const;
export type ApiKeyKind = (typeof API_KEY_KINDS)[number];
export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(API_KEY_KINDS),
});
export type ApiKeyCreateInput = z.infer<typeof apiKeyCreateSchema>;

// --- Automations (outgoing webhooks) ----------------------------------------

/**
 * When an automation fires: on a change to an appointment, or some time before it
 * starts (reminders) or after it ends (follow-ups).
 */
export const AUTOMATION_TRIGGERS = [
  "created",
  "rescheduled",
  "cancelled",
  "no_show",
  "before",
  "after",
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

/** The event name each trigger sends (also in the X-Nyspero-Event header). */
export const AUTOMATION_EVENTS: Record<AutomationTrigger, string> = {
  created: "appointment.created",
  rescheduled: "appointment.rescheduled",
  cancelled: "appointment.cancelled",
  no_show: "appointment.no_show",
  before: "appointment.reminder",
  after: "appointment.followup",
};

/**
 * Data an automation can send, by group, named by its path in the data:
 * { event, appointment: {…}, customer: {…}, business: {…} }. Placeholders use the same
 * paths, so {{customer.first_name}} is the customer's first name.
 */
export const AUTOMATION_FIELDS = {
  appointment: [
    "event",
    "appointment.code",
    "appointment.status",
    "appointment.date",
    "appointment.time",
    "appointment.time_text",
    "appointment.end_time",
    "appointment.weekday",
    "appointment.date_text",
    "appointment.starts_at",
    "appointment.ends_at",
    "appointment.service",
    "appointment.duration_minutes",
    "appointment.professional",
    "appointment.location",
    "appointment.location_address",
    "appointment.price",
    "appointment.price_text",
    "appointment.booked_via",
    "appointment.answers",
    "appointment.previous_date",
    "appointment.previous_time",
    "appointment.survey_link",
    "appointment.meeting_link",
    "appointment.booking_link",
  ],
  customer: [
    "customer.name",
    "customer.first_name",
    "customer.last_name",
    "customer.phone",
    "customer.phone_digits",
    "customer.email",
  ],
  business: [
    "business.name",
    "business.phone",
    "business.address",
    "business.booking_page",
    "business.time_zone",
  ],
} as const;
export type AutomationGroup = keyof typeof AUTOMATION_FIELDS;
export type AutomationField = (typeof AUTOMATION_FIELDS)[AutomationGroup][number];
export const AUTOMATION_GROUPS = Object.keys(AUTOMATION_FIELDS) as AutomationGroup[];
export const ALL_AUTOMATION_FIELDS = Object.values(AUTOMATION_FIELDS).flat() as AutomationField[];

/** Longest an automation can wait before or after an appointment: 30 days. */
export const MAX_AUTOMATION_OFFSET_MIN = 30 * 24 * 60;

const headerName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9-]+$/, "invalid_header");
const extraName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9_.-]+$/, "invalid_field_name");

/**
 * The steps of a flow, run in order: "webhook" sends to any URL that takes webhooks;
 * "whatsapp", "email" and "sms" message the appointment's customer; "wait" holds the steps
 * after it back for a while.
 */
export const AUTOMATION_ACTION_TYPES = ["webhook", "whatsapp", "email", "sms", "wait"] as const;
/** Steps in one flow, waits included. */
export const MAX_AUTOMATION_ACTIONS = 10;
/** Systems one flow can tell. */
export const MAX_AUTOMATION_WEBHOOKS = 5;

/** Made by the editor, so deliveries and test results can point at their step. */
const stepId = z.string().regex(/^[A-Za-z0-9-]{1,40}$/);

export const WEBHOOK_METHODS = ["POST", "PUT", "PATCH"] as const;

const PRIVATE_IPV4 = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * A host inside the server's own network (localhost, a private IP, a container's name like
 * "crm"), where plain http never leaves the machine. Those addresses are refused when sending
 * unless the install allows them (WEBHOOKS_ALLOW_PRIVATE).
 */
function insideNetwork(host: string) {
  const name = host.toLowerCase();
  return (
    !name.includes(".") ||
    name.endsWith(".localhost") ||
    name.endsWith(".local") ||
    name.endsWith(".internal") ||
    PRIVATE_IPV4.test(name)
  );
}
export const WEBHOOK_AUTH_TYPES = ["none", "basic", "header", "jwt"] as const;
export const WEBHOOK_BODY_MODES = ["fields", "json"] as const;

/**
 * How the receiving system checks the call comes from us, the usual ways webhooks offer:
 * nothing, a user and password (Basic), a token in a header ("Authorization: Bearer …"),
 * or a JWT signed with a shared secret (HS256, made fresh for every send).
 */
export const webhookAuthSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("basic"),
    username: z.string().trim().min(1).max(200),
    password: z.string().min(1).max(500),
  }),
  z.object({ type: z.literal("header"), name: headerName, value: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("jwt"), secret: z.string().min(1).max(500) }),
]);
export type WebhookAuth = z.output<typeof webhookAuthSchema>;

const PLACEHOLDER = /\{\{\s*([A-Za-z_.]+)\s*\}\}/g;
/** What a placeholder can name: one field, or a whole group ({{customer}}) as an object. */
const PLACEHOLDER_NAMES = new Set<string>([...ALL_AUTOMATION_FIELDS, ...AUTOMATION_GROUPS]);

/** The value at a path of the data: "customer.first_name" → values.customer.first_name. */
export function valueAt(values: Record<string, unknown>, path: string): unknown {
  let value: unknown = values;
  for (const key of path.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Fields nested by group, as the data has them: "customer.name" → { customer: { name } }. */
export function nestFields(
  fields: readonly AutomationField[],
  value: (field: AutomationField) => unknown,
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    const [group = "", key] = field.split(".");
    // Fields are Nyspero's own names, never typed by anyone; still, no name may reach
    // an object's prototype.
    if (group === "__proto__" || group === "constructor" || key === "__proto__") continue;
    if (!key) {
      data[group] = value(field);
      continue;
    }
    const groupData = (data[group] ?? {}) as Record<string, unknown>;
    groupData[key] = value(field);
    data[group] = groupData;
  }
  return data;
}

/**
 * The body of a step that sends fields: the chosen ones (all when null), nested by group
 * in the data's order, then its extra values with their placeholders filled.
 */
export function fieldsBody(
  action: { fields: readonly AutomationField[] | null; extra: { name: string; value: string }[] },
  values: Record<string, unknown>,
): Record<string, unknown> {
  const chosen = ALL_AUTOMATION_FIELDS.filter((field) => action.fields?.includes(field) ?? true);
  const data = nestFields(chosen, (field) => valueAt(values, field) ?? null);
  for (const { name, value } of action.extra) data[name] = renderTemplate(value, values);
  return data;
}

/**
 * Fills a JSON body written by hand. Inside quotes, {{field}} becomes the field's text
 * (escaped, so quotes in a name can't break it); on its own it becomes the JSON value
 * (a number, text in quotes, an object or null). Throws when the result isn't valid JSON.
 */
export function renderJsonTemplate(template: string, values: Record<string, unknown>): unknown {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < template.length; i++) {
    if (template.startsWith("{{", i)) {
      const end = template.indexOf("}}", i + 2);
      const name = end > 0 ? template.slice(i + 2, end).trim() : "";
      if (/^[A-Za-z_.]+$/.test(name)) {
        const value = valueAt(values, name);
        out += inString
          ? JSON.stringify(
              value === null || value === undefined || typeof value === "object"
                ? ""
                : String(value),
            ).slice(1, -1)
          : JSON.stringify(value === undefined ? null : value);
        i = end + 1;
        continue;
      }
    }
    const char = template[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    }
    out += char;
  }
  return JSON.parse(out);
}

/** Why a JSON body can't be used, or null: "invalid_json", "json_not_object", "unknown_field". */
export function jsonTemplateProblem(template: string): string | null {
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (!PLACEHOLDER_NAMES.has(match[1] ?? "")) return "unknown_field";
  }
  const sample = nestFields(ALL_AUTOMATION_FIELDS, () => "x");
  try {
    const value = renderJsonTemplate(template, sample);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? null
      : "json_not_object";
  } catch {
    return "invalid_json";
  }
}

export const webhookActionSchema = z
  .object({
    id: stepId,
    type: z.literal("webhook"),
    method: z.enum(WEBHOOK_METHODS).default("POST"),
    url: z
      .string()
      .trim()
      .max(2000)
      .superRefine((value, ctx) => {
        const match = /^(https?):\/\/([a-z0-9.-]+)(:\d+)?(\/[^\s]*)?$/i.exec(value);
        if (!match) ctx.addIssue({ code: "custom", message: "invalid_url" });
        // Appointment data is personal: it only crosses the internet encrypted.
        else if (match[1]?.toLowerCase() === "http" && !insideNetwork(match[2] ?? "")) {
          ctx.addIssue({ code: "custom", message: "https_required" });
        }
      }),
    auth: webhookAuthSchema.default({ type: "none" }),
    headers: z
      .array(z.object({ name: headerName, value: z.string().max(2000) }))
      .max(10)
      .default([]),
    /** "fields": the data picked below, nested by group; "json": the body written by hand. */
    body: z.enum(WEBHOOK_BODY_MODES).default("fields"),
    /** The body for "json", with {{field}} placeholders. */
    json: z.string().max(20_000).default(""),
    /** The fields to send; null sends all of them. */
    fields: z
      .array(z.enum(ALL_AUTOMATION_FIELDS as [AutomationField, ...AutomationField[]]))
      .max(50)
      .nullable()
      .default(null),
    /** Fixed or templated values ("Hola {{customer.first_name}}…") added to the data. */
    extra: z
      .array(z.object({ name: extraName, value: z.string().max(2000) }))
      .max(20)
      .default([]),
  })
  .refine(
    (action) =>
      action.body !== "fields" ||
      action.fields === null ||
      action.fields.length > 0 ||
      action.extra.length > 0,
    { message: "fields_required", path: ["fields"] },
  )
  .superRefine((action, ctx) => {
    if (action.body !== "json") return;
    const problem = action.json.trim() ? jsonTemplateProblem(action.json) : "json_required";
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["json"] });
  });
export type WebhookAction = z.output<typeof webhookActionSchema>;

const WHATSAPP_TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const WHATSAPP_TEMPLATE_LANGUAGE = /^[a-z]{2,3}(_[A-Za-z]{2,8})?$/;
/** Most variables one template step can fill. */
export const MAX_WHATSAPP_VARIABLES = 20;

const whatsappTemplateName = z
  .string()
  .trim()
  .refine((value) => WHATSAPP_TEMPLATE_NAME.test(value), "template_required");
const whatsappTemplateLanguage = z
  .string()
  .trim()
  .refine((value) => WHATSAPP_TEMPLATE_LANGUAGE.test(value), "template_required");
/** One variable of a template: its name there, and the text for it. */
const whatsappVariable = z.object({
  name: z.string().refine((value) => /^[a-z0-9_]{1,60}$/.test(value), "invalid_value"),
  value: z
    .string()
    .max(1000)
    .superRefine((value, ctx) => {
      for (const match of value.matchAll(PLACEHOLDER)) {
        if (!PLACEHOLDER_NAMES.has(match[1] ?? "")) {
          ctx.addIssue({ code: "custom", message: "unknown_field" });
        }
      }
    }),
});

/** Sends an approved template to the appointment's customer, on the business's number. */
export const whatsappActionSchema = z.object({
  id: stepId,
  type: z.literal("whatsapp"),
  /** The template's name in the WhatsApp account, with the language it was approved in. */
  template: whatsappTemplateName,
  language: whatsappTemplateLanguage,
  /** The text for each variable of the template, with {{field}} placeholders. */
  variables: z.array(whatsappVariable).max(MAX_WHATSAPP_VARIABLES).default([]),
});
export type WhatsappAction = z.output<typeof whatsappActionSchema>;

/** Text someone can write with {{field}} placeholders. */
const placeholderText = (max: number) =>
  z
    .string()
    .max(max)
    .superRefine((value, ctx) => {
      for (const match of value.matchAll(PLACEHOLDER)) {
        if (!PLACEHOLDER_NAMES.has(match[1] ?? "")) {
          ctx.addIssue({ code: "custom", message: "unknown_field" });
        }
      }
    });

/**
 * Emails the appointment's customer with a ready-made text. A business sending through its
 * own account can reword it; empty keeps the ready-made subject and body.
 */
export const emailActionSchema = z.object({
  id: stepId,
  type: z.literal("email"),
  template: z.enum(EMAIL_TEMPLATE_NAMES),
  language: z.enum(LOCALES),
  subject: placeholderText(200).default(""),
  body: placeholderText(5000).default(""),
});
export type EmailAction = z.output<typeof emailActionSchema>;

/**
 * Texts the appointment's customer. Like an email, it starts from a ready-made text, and a
 * business sending through its own account can reword it; empty keeps the ready-made one.
 */
export const smsActionSchema = z.object({
  id: stepId,
  type: z.literal("sms"),
  template: z.enum(SMS_TEMPLATE_NAMES),
  language: z.enum(LOCALES),
  body: placeholderText(1000).default(""),
});
export type SmsAction = z.output<typeof smsActionSchema>;

export const waitActionSchema = z.object({
  id: stepId,
  type: z.literal("wait"),
  minutes: z.number().int().min(1).max(MAX_AUTOMATION_OFFSET_MIN),
});
export type WaitAction = z.output<typeof waitActionSchema>;

export const automationActionSchema = z.discriminatedUnion("type", [
  webhookActionSchema,
  whatsappActionSchema,
  emailActionSchema,
  smsActionSchema,
  waitActionSchema,
]);
export type AutomationAction = z.output<typeof automationActionSchema>;

export const automationSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    trigger: z.enum(AUTOMATION_TRIGGERS),
    /**
     * Minutes before the start, for "before": the moment the flow starts. Other triggers start
     * the moment they happen and wait with wait steps; flows saved before those existed may
     * still hold a wait here (after the end for "after", before every step for changes).
     */
    offsetMin: z.number().int().min(0).max(MAX_AUTOMATION_OFFSET_MIN).default(0),
    actions: z.array(automationActionSchema).min(1).max(MAX_AUTOMATION_ACTIONS),
    active: z.boolean().default(true),
  })
  .refine((automation) => automation.trigger !== "before" || automation.offsetMin > 0, {
    message: "offset_required",
    path: ["offsetMin"],
  })
  .refine(
    (automation) =>
      new Set(automation.actions.map((action) => action.id)).size === automation.actions.length,
    { message: "duplicate_action", path: ["actions"] },
  )
  .refine(
    (automation) => {
      const senders = automation.actions.filter((action) => action.type !== "wait").length;
      return senders > 0 && senders <= MAX_AUTOMATION_WEBHOOKS;
    },
    { message: "webhook_required", path: ["actions"] },
  );
export type AutomationInput = z.input<typeof automationSchema>;

/**
 * Runs a flow right away to see how each step answers: with an appointment of the business
 * or example data, saved or not (unsaved drafts are signed with a throwaway secret).
 */
export const automationTestSchema = z.object({
  automation: automationSchema,
  /** The saved automation being edited: its secret signs the test and it shows in its history. */
  automationId: z.string().min(1).optional(),
  /** null or missing: example data. */
  appointmentId: z.string().min(1).nullable().optional(),
  /** Only this step; missing: every step. */
  actionId: z.string().min(1).optional(),
});
export type AutomationTestInput = z.input<typeof automationTestSchema>;

/**
 * A template's variables with their data filled in. WhatsApp refuses a variable that's
 * empty or holds line breaks, so those read as a dash and a single line.
 */
export function whatsappVariables(
  variables: readonly { name: string; value: string }[],
  values: Record<string, unknown>,
): { name: string; text: string }[] {
  return variables.map(({ name, value }) => ({
    name,
    text: renderTemplate(value, values).replace(/\s+/g, " ").trim() || "-",
  }));
}

const WHATSAPP_META_ID = /^\d{5,40}$/;
const whatsappMetaId = z
  .string()
  .trim()
  .refine((value) => WHATSAPP_META_ID.test(value), "invalid_meta_id");

/** A business's own WhatsApp number. Blank secrets keep the ones already saved. */
export const whatsappConnectionSchema = z.object({
  phoneNumberId: whatsappMetaId,
  wabaId: z
    .string()
    .trim()
    .refine((value) => value === "" || WHATSAPP_META_ID.test(value), "invalid_meta_id")
    .default(""),
  accessToken: z.string().trim().max(4000).default(""),
  appSecret: z.string().trim().max(255).default(""),
});
export type WhatsappConnectionInput = z.input<typeof whatsappConnectionSchema>;

/** Sends one template to a chosen number, to see the connection working. */
export const whatsappTestSchema = z.object({
  phone: z.string().trim().min(1).max(40),
  template: whatsappTemplateName,
  language: whatsappTemplateLanguage,
  variables: z.array(whatsappVariable).max(MAX_WHATSAPP_VARIABLES).default([]),
});
export type WhatsappTestInput = z.input<typeof whatsappTestSchema>;

const EMAIL_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** A business's own email account. A blank password keeps the one already saved. */
export const emailConnectionSchema = z.object({
  provider: z.enum(EMAIL_PROVIDER_IDS),
  host: z
    .string()
    .trim()
    .refine((value) => EMAIL_HOST.test(value), "invalid_email_host"),
  port: z
    .number()
    .int()
    .refine((value) => (EMAIL_PORTS as readonly number[]).includes(value), "invalid_email_port"),
  username: z.string().trim().min(1).max(320),
  password: z.string().trim().max(1000).default(""),
  fromEmail: z.email().max(320),
});
export type EmailConnectionInput = z.input<typeof emailConnectionSchema>;

/** Sends one ready-made email to a chosen address, to see the account working. */
export const emailTestSchema = z.object({
  to: z.email().max(320),
  template: z.enum(EMAIL_TEMPLATE_NAMES),
  language: z.enum(LOCALES),
});
export type EmailTestInput = z.input<typeof emailTestSchema>;

const TWILIO_ACCOUNT_SID = /^AC[0-9a-f]{32}$/i;
const TWILIO_KEY_SID = /^SK[0-9a-f]{32}$/i;
const TWILIO_SERVICE_SID = /^MG[0-9a-f]{32}$/i;
/** Where texts go out from: a number with its country code, or a messaging service. */
export function isSmsSender(value: string) {
  return /^\+[1-9]\d{6,14}$/.test(value) || TWILIO_SERVICE_SID.test(value);
}

/** A Twilio account to send texts on. A blank secret keeps the one already saved. */
export const smsConnectionSchema = z.object({
  accountSid: z
    .string()
    .trim()
    .refine((value) => TWILIO_ACCOUNT_SID.test(value), "invalid_account_sid"),
  apiKeySid: z
    .string()
    .trim()
    .refine((value) => TWILIO_KEY_SID.test(value), "invalid_api_key_sid"),
  apiKeySecret: z.string().trim().max(255).default(""),
  sender: z
    .string()
    .trim()
    .transform((value) => (value.startsWith("+") ? value.replace(/[\s().-]/g, "") : value))
    .refine(isSmsSender, "invalid_sms_sender"),
});
export type SmsConnectionInput = z.input<typeof smsConnectionSchema>;

/** Sends one ready-made text to a chosen number, to see the account working. */
export const smsTestSchema = z.object({
  phone: z.string().trim().min(1).max(40),
  template: z.enum(SMS_TEMPLATE_NAMES),
  language: z.enum(LOCALES),
});
export type SmsTestInput = z.input<typeof smsTestSchema>;

/**
 * Fills a text line by line, leaving out each line with a field that has no value, so an
 * email never says "Address:" and nothing after it.
 */
export function renderEmailText(text: string, values: Record<string, unknown>): string {
  const lines = text.split("\n").filter((line) => {
    const fields = [...line.matchAll(PLACEHOLDER)];
    return fields.every((match) => renderTemplate(match[0], values).trim() !== "");
  });
  return renderTemplate(lines.join("\n"), values);
}

/** Replaces {{field}} with the field's value; unknown fields and whole groups become empty. */
export function renderTemplate(template: string, values: Record<string, unknown>): string {
  return template.replace(PLACEHOLDER, (_, field: string) => {
    const value = valueAt(values, field);
    return value === null || value === undefined || typeof value === "object" ? "" : String(value);
  });
}

/**
 * What someone can do in a business: admins manage everything about it; professionals see
 * and book only their own appointments (linked to their professional profile).
 */
export const BUSINESS_ROLES = ["admin", "professional"] as const;
export type BusinessRole = (typeof BUSINESS_ROLES)[number];

const memberRole = z.object({
  role: z.enum(BUSINESS_ROLES),
  /** The professional profile a "professional" user is; null for admins. */
  resourceId: z.string().min(1).nullable().default(null),
});

function requireProfile(
  member: { role?: BusinessRole; resourceId?: string | null },
  ctx: z.RefinementCtx,
) {
  if (member.role === "professional" && !member.resourceId) {
    ctx.addIssue({ code: "custom", message: "required", path: ["resourceId"] });
  }
}

/**
 * Gives someone access with an account the business creates for them. The password is
 * needed only when the email has no account yet.
 */
export const memberCreateSchema = memberRole
  .extend({ name: personName, email, password: password.optional() })
  .superRefine(requireProfile);
export type MemberCreateInput = z.input<typeof memberCreateSchema>;

export const memberUpdateSchema = memberRole.superRefine(requireProfile);
export type MemberUpdateInput = z.input<typeof memberUpdateSchema>;

export const passwordResetSchema = z.object({ password });

/** The signed-in person's own name and email. A new email needs the current password. */
export const accountUpdateSchema = z.object({
  name: personName,
  email,
  currentPassword: z.string().max(128).optional(),
});
export type AccountUpdateInput = z.input<typeof accountUpdateSchema>;

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});
export type PasswordChangeInput = z.input<typeof passwordChangeSchema>;

/**
 * Whether one business's appointments go to the person's connected calendar and, for its
 * owners and admins, whose: these professionals, or everyone's when null. A professional
 * always gets their own appointments.
 */
export const calendarTargetSchema = z.object({
  businessId: z.string().min(1),
  enabled: z.boolean(),
  resourceIds: z.array(z.string().min(1)).max(500).nullable().optional(),
});
export type CalendarTargetInput = z.input<typeof calendarTargetSchema>;

/**
 * The guided tours of the admin: "welcome" walks through every section the first time, and
 * each section has a short one for the first visit. Each is shown once per person.
 */
// --- Sales ----------------------------------------------------------------

/** How customers pay at the counter: Nyspero records it. */
export const PAYMENT_METHODS = ["cash", "card", "transfer", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** Plus money paid on the booking page, which nobody picks by hand. */
export const MONEY_METHODS = [...PAYMENT_METHODS, "online"] as const;
export type MoneyMethod = (typeof MONEY_METHODS)[number];
/** Plus what a sale can be paid with besides money: a deposit left before. */
export const SALE_PAYMENT_METHODS = [...PAYMENT_METHODS, "deposit", "gift_card"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];
export const SALE_ITEM_KINDS = ["service", "product", "gift_card"] as const;
export type SaleItemKind = (typeof SALE_ITEM_KINDS)[number];

/** An amount in minor currency units. */
const money = z.number().int().min(0).max(1e12);

export const saleItemSchema = z
  .object({
    kind: z.enum(["service", "product"]),
    /** For "product": what's sold; stock goes down at the sale's location. */
    productId: z.string().min(1).optional(),
    /** May be left out when charging an appointment whose service was deleted since. */
    serviceId: z.string().min(1).nullable().default(null),
    /** The appointment being charged, if the line is one. */
    appointmentId: z.string().min(1).optional(),
    /** Who did it, for commissions. */
    resourceId: z.string().min(1).nullable().default(null),
    quantity: z.number().int().min(1).max(999).default(1),
    unitPrice: money,
    discountAmount: money.default(0),
  })
  .refine(
    (item) =>
      item.kind === "product" ? Boolean(item.productId) : item.serviceId || item.appointmentId,
    { message: "required", path: ["serviceId"] },
  );
export type SaleItemInput = z.input<typeof saleItemSchema>;

export const salePaymentSchema = z.object({
  method: z.enum(SALE_PAYMENT_METHODS),
  amount: money,
  /** For "deposit": which one. */
  depositId: z.string().min(1).optional(),
  /** For "gift_card": the card whose balance pays. */
  giftCardId: z.string().min(1).optional(),
});

/**
 * A sale: its lines, a discount on the whole, tips per professional and how it was paid.
 * The payments must add up to the total plus the tips.
 */
export const saleSchema = z.object({
  /** Without it, the location of the first appointment charged, or the only one. */
  locationId: z.string().min(1).optional(),
  customerId: z.string().min(1).nullable().default(null),
  internal: z.boolean().default(false),
  /** A discount code used at the counter: counts as one of its uses. */
  giftCardId: z.string().min(1).optional(),
  items: z.array(saleItemSchema).min(1).max(100),
  discountAmount: money.default(0),
  tips: z
    .array(z.object({ resourceId: z.string().min(1), amount: money.min(1) }))
    .max(50)
    .default([]),
  payments: z.array(salePaymentSchema).max(10),
  note: optionalText(500),
});
export type SaleInput = z.input<typeof saleSchema>;

/** Money left in advance by a customer, for an appointment or a later visit. */
export const depositSchema = z.object({
  customerId: z.string().min(1),
  appointmentId: z.string().min(1).nullable().default(null),
  locationId: z.string().min(1).optional(),
  amount: money.min(1),
  method: z.enum(PAYMENT_METHODS),
  note: optionalText(300),
});
export type DepositInput = z.input<typeof depositSchema>;

// --- Gift cards -------------------------------------------------------------

/**
 * "discount": a code that takes a percentage or an amount off, on the booking page or at
 * the counter. "balance": a card sold (or given) with money on it, spent as a payment.
 */
export const GIFT_CARD_KINDS = ["discount", "balance"] as const;
export type GiftCardKind = (typeof GIFT_CARD_KINDS)[number];

/** "VERANO20", "GC-7K2M": letters, numbers and dashes; typed in any case. */
export const giftCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, "invalid_code");

const giftCardCommon = {
  code: giftCodeSchema,
  /** First and last day it works, in the business's time zone; null: no limit. */
  validFrom: calendarDate.nullable().default(null),
  validUntil: calendarDate.nullable().default(null),
  customerId: z.string().min(1).nullable().default(null),
  note: optionalText(300),
};

export const giftCardSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("discount"),
      ...giftCardCommon,
      /** A percentage off, or else a fixed amount off (`amount`). */
      percent: z.number().int().min(1).max(100).nullable().default(null),
      amount: money.min(1).nullable().default(null),
      /** How many times it can be used in all; null: no limit. */
      maxUses: z.number().int().min(1).max(100_000).nullable().default(null),
    }),
    z.object({
      kind: z.literal("balance"),
      ...giftCardCommon,
      amount: money.min(1),
      /** How it was paid for, recorded as a sale; null when it's given away. */
      paidWith: z.enum(PAYMENT_METHODS).nullable().default(null),
      locationId: z.string().min(1).optional(),
    }),
  ])
  .refine((card) => card.kind === "balance" || (card.percent === null) !== (card.amount === null), {
    message: "percent_or_amount",
    path: ["percent"],
  })
  .refine((card) => !card.validFrom || !card.validUntil || card.validFrom <= card.validUntil, {
    message: "end_before_start",
    path: ["validUntil"],
  });
export type GiftCardInput = z.input<typeof giftCardSchema>;

export const giftCardPatchSchema = z
  .object({
    active: z.boolean(),
    validFrom: calendarDate.nullable(),
    validUntil: calendarDate.nullable(),
    maxUses: z.number().int().min(1).max(100_000).nullable(),
    note: optionalText(300),
  })
  .partial();

// --- Products and stock -------------------------------------------------------

/**
 * The lists products are organised by, kept per business so everyone picks the same
 * "Coca-Cola" instead of typing it differently each time.
 */
export const PRODUCT_ATTRIBUTE_KINDS = ["category", "brand"] as const;
export type ProductAttributeKind = (typeof PRODUCT_ATTRIBUTE_KINDS)[number];

/** What a product's content is measured in: "400 ml", "80 g", "12 unidades". */
export const PRODUCT_UNITS = ["ml", "l", "g", "kg", "oz", "unit"] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

/** How people write each unit, without accents: "gr", "litros", "und"… */
const UNIT_WORDS: Record<ProductUnit, string[]> = {
  ml: ["ml", "mls", "cc", "mililitro", "mililitros", "milliliter", "milliliters"],
  l: ["l", "lt", "lts", "litro", "litros", "liter", "liters", "litre", "litres"],
  g: ["g", "gr", "grs", "gramo", "gramos", "gram", "grams"],
  kg: ["kg", "kgs", "kilo", "kilos", "kilogramo", "kilogramos", "kilogram", "kilograms"],
  oz: ["oz", "onza", "onzas", "ounce", "ounces"],
  unit: ["u", "un", "und", "unds", "ud", "uds", "unid", "unidad", "unidades", "unit", "units"],
};

/**
 * A product's content as people write it: "400ml", "80 gr", "1,5 litros", "2 unidades",
 * "Botella 500 ml", or just "Unidad" (one). Null when there's no number and unit in it.
 */
export function parseContent(text: string): { content: number; unit: ProductUnit } | null {
  const plain = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  const unitOf = (word: string) =>
    PRODUCT_UNITS.find((unit) => UNIT_WORDS[unit].includes(word.replace(/\.$/, "")));
  const alone = unitOf(plain);
  if (alone === "unit") return { content: 1, unit: "unit" };
  // The number starts where a run of digits starts: tried from inside one, a cell of
  // digits that ends in no unit took quadratic time, enough to stall the server.
  const match = plain.match(/(?:^|[^\d.,])(\d+(?:[.,]\d+)?)\s*([a-z]+\.?)$/);
  const unit = match?.[2] ? unitOf(match[2]) : undefined;
  const content = Number(match?.[1]?.replace(",", "."));
  return unit && content > 0 && content <= 1e6 ? { content, unit } : null;
}

/**
 * What tells two entries of a list apart: case, accents, spaces and signs don't, so
 * "Coca-Cola", "coca cola" and "CocaCola" are the same brand, and "400ml" is "400 ml".
 */
export function attributeKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** The usual IVA (VAT) by country, in percent, offered when a price includes it. */
export const DEFAULT_TAX_RATES: Record<string, number> = {
  AR: 21,
  BO: 13,
  CL: 19,
  CO: 19,
  CR: 13,
  DO: 18,
  EC: 15,
  ES: 21,
  GT: 12,
  HN: 15,
  MX: 16,
  NI: 15,
  PA: 7,
  PE: 18,
  PY: 10,
  SV: 13,
  UY: 22,
  VE: 16,
};

export const productAttributeSchema = z.object({
  kind: z.enum(PRODUCT_ATTRIBUTE_KINDS),
  /** "Cuidado capilar", "Pantene". */
  name: z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/g, " "))
    .pipe(z.string().min(1).max(80)),
});
export type ProductAttributeInput = z.input<typeof productAttributeSchema>;

/** How a product's own commission is given: a percent of the sale or an amount per unit. */
export const COMMISSION_TYPES = ["percent", "fixed"] as const;
export type CommissionType = (typeof COMMISSION_TYPES)[number];

const listId = z.string().min(1).nullable().default(null);

const productFields = z.object({
  name: z.string().trim().min(1).max(160),
  /** Barcode or the business's own reference; what a bulk upload recognises it by. */
  sku: optionalText(60),
  categoryId: listId,
  brandId: listId,
  /** How much it holds, in `unit`: 400 (ml). Both or neither. */
  content: z.number().positive().max(1e6).nullable().default(null),
  unit: z.enum(PRODUCT_UNITS).nullable().default(null),
  description: optionalText(1000),
  /** Sale price, price for the team (internal sales) and what it costs, in minor units. */
  priceAmount: money,
  internalPriceAmount: money.nullable().default(null),
  costAmount: money.nullable().default(null),
  /** Paid to whoever sells it, instead of their usual product commission. */
  commissionValue: z.number().min(0).max(1e12).nullable().default(null),
  commissionType: z.enum(COMMISSION_TYPES).default("percent"),
  /** The price includes this IVA (VAT), in percent; null when it doesn't say. */
  taxRate: z.number().min(0).max(100).nullable().default(null),
  /** Sold to customers; off for supplies used only in the services. */
  forSale: z.boolean().default(true),
  active: z.boolean().default(true),
  /** Units already there when it's created, by location. */
  initialStock: z
    .array(z.object({ locationId: z.string().min(1), quantity: z.number().int().min(0).max(1e6) }))
    .max(100)
    .optional(),
  /** A warning shows when stock at a location goes down to `alertAt`; null: no warning. */
  alerts: z
    .array(
      z.object({
        locationId: z.string().min(1),
        alertAt: z.number().int().min(0).max(1e6).nullable(),
      }),
    )
    .max(100)
    .optional(),
});

/** A percent commission can't be over 100. */
const commissionFits = (value: { commissionType?: string; commissionValue?: number | null }) =>
  value.commissionType !== "percent" ||
  value.commissionValue === null ||
  value.commissionValue === undefined ||
  value.commissionValue <= 100;

/** "400" needs its unit, and a unit needs how many: the field that's missing, if one is. */
export function missingContentField(value: {
  content?: number | null;
  unit?: string | null;
}): "content" | "unit" | null {
  const content = value.content ?? null;
  const unit = value.unit ?? null;
  if (content !== null && unit === null) return "unit";
  if (content === null && unit !== null) return "content";
  return null;
}

export const productSchema = productFields
  .refine(commissionFits, { message: "too_big", path: ["commissionValue"] })
  .superRefine((value, context) => {
    const missing = missingContentField(value);
    if (missing) context.addIssue({ code: "custom", message: "required", path: [missing] });
  });
/**
 * Changes to a product: any of its fields. Defaults fill in what wasn't sent, so the server
 * keeps only the fields in the request, and checks the commission and content as a whole.
 */
export const productUpdateSchema = productFields.partial();
export type ProductInput = z.input<typeof productSchema>;

/**
 * A bulk upload of products, as the cells say (numbers are read on the server, which knows
 * the currency). Recognised by barcode, else by name, brand and content; new categories and
 * brands are created on the way.
 */
export const MAX_PRODUCT_IMPORT_ROWS = 5000;
const cell = z.string().max(2000).default("");
export const productImportSchema = z.object({
  rows: z
    .array(
      z.object({
        sku: cell,
        name: cell,
        category: cell,
        brand: cell,
        /** "400 ml", "80 g", "2 unidades". */
        content: cell,
        cost: cell,
        price: cell,
        internalPrice: cell,
        commission: cell,
        commissionType: cell,
        description: cell,
        status: cell,
        taxIncluded: cell,
        taxRate: cell,
        /** Units counted at each location (by location id); empty leaves it as it is. */
        stock: z.record(z.string(), cell).default({}),
      }),
    )
    .min(1)
    .max(MAX_PRODUCT_IMPORT_ROWS),
  apply: z.boolean().default(false),
});
export type ProductImportInput = z.input<typeof productImportSchema>;

/**
 * What moves stock by hand. "purchase": units come in. "adjustment": a count, which sets
 * the stock to `quantity`. "internal": used by the business. "transfer": to another location.
 * Sales and voided sales move stock on their own ("sale", "return").
 */
export const MANUAL_STOCK_KINDS = ["purchase", "adjustment", "internal", "transfer"] as const;
export const STOCK_MOVEMENT_KINDS = [
  "purchase",
  "adjustment",
  "internal",
  "transfer_out",
  "transfer_in",
  "sale",
  "return",
] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];

export const stockMovementSchema = z
  .object({
    kind: z.enum(MANUAL_STOCK_KINDS),
    productId: z.string().min(1),
    locationId: z.string().min(1),
    /** Units in or out; for an adjustment, the units counted. */
    quantity: z.number().int().min(0).max(1e6),
    toLocationId: z.string().min(1).optional(),
    /** For purchases: what each unit cost. */
    unitCost: money.nullable().default(null),
    note: optionalText(300),
  })
  .refine((move) => move.kind === "adjustment" || move.quantity > 0, {
    message: "too_small",
    path: ["quantity"],
  })
  .refine(
    (move) =>
      move.kind !== "transfer" || (move.toLocationId && move.toLocationId !== move.locationId),
    {
      message: "required",
      path: ["toLocationId"],
    },
  );
export type StockMovementInput = z.input<typeof stockMovementSchema>;

// --- Cash register --------------------------------------------------------

/**
 * Money that moves outside of sales. "income" and "expense": other income and expenses.
 * "transfer_out"/"transfer_in": cash taken out of a location's drawer (to the bank, or to
 * another location). "adjustment": the cash counted differs from what was expected.
 */
export const CASH_MOVEMENT_KINDS = [
  "income",
  "expense",
  "transfer_out",
  "transfer_in",
  "adjustment",
] as const;
export type CashMovementKind = (typeof CASH_MOVEMENT_KINDS)[number];

export const cashMovementSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["income", "expense"]),
    locationId: z.string().min(1),
    amount: money.min(1),
    method: z.enum(PAYMENT_METHODS),
    /** "Arriendo", "Proveedor", "Servicios públicos"… free text with suggestions. */
    category: optionalText(80),
    description: optionalText(300),
  }),
  z.object({
    kind: z.literal("transfer"),
    locationId: z.string().min(1),
    amount: money.min(1),
    /** Another location's drawer; left out, the cash leaves (to the bank). */
    toLocationId: z.string().min(1).optional(),
    description: optionalText(300),
  }),
  z.object({
    kind: z.literal("adjustment"),
    locationId: z.string().min(1),
    /** The cash counted in the drawer: it becomes the cash in the register. */
    counted: money,
    description: optionalText(300),
  }),
]);
export type CashMovementInput = z.input<typeof cashMovementSchema>;

export const TOURS = [
  "welcome",
  "agenda",
  "customers",
  "services",
  "professionals",
  "locations",
  "hours",
  "settings",
] as const;
export type Tour = (typeof TOURS)[number];
export type GrantAccessInput = z.infer<typeof grantAccessSchema>;

export const acceptInvitationSchema = z.object({ name: personName, password });
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

/** How long a survey link can stay open: a day, two days or a week. */
export const SURVEY_VALID_HOURS = [24, 48, 168] as const;
/** Longest comment a customer can leave with their rating. */
export const SURVEY_COMMENT_MAX = 1000;

/** A business's survey: on or off, and how long each link stays open. */
export const surveySettingsSchema = z.object({
  enabled: z.boolean().optional(),
  validHours: z
    .number()
    .int()
    .refine((value) => (SURVEY_VALID_HOURS as readonly number[]).includes(value), "invalid_value")
    .optional(),
});
export type SurveySettingsInput = z.infer<typeof surveySettingsSchema>;

/** A customer's answer: 1 to 5 stars and, if they want, a comment. */
export const surveyAnswerSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: optionalText(SURVEY_COMMENT_MAX).optional(),
});
export type SurveyAnswerInput = z.infer<typeof surveyAnswerSchema>;
