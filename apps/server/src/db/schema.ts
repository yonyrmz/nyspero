import {
  API_KEY_KINDS,
  AUTOMATION_TRIGGERS,
  type AutomationAction,
  type BookingAnswer,
  type BookingForm,
  BUSINESS_ROLES,
  CASH_MOVEMENT_KINDS,
  COMMISSION_TYPES,
  DEFAULT_BOOKING_FORM,
  GENDERS,
  GIFT_CARD_KINDS,
  MONEY_METHODS,
  PAGE_THEMES,
  PAYMENT_METHODS,
  PRODUCT_ATTRIBUTE_KINDS,
  PRODUCT_UNITS,
  SALE_ITEM_KINDS,
  SALE_PAYMENT_METHODS,
  SERVICE_MODES,
  SERVICE_PAYMENT_MODES,
  STOCK_MOVEMENT_KINDS,
  WHATSAPP_MODES,
} from "@nyspero/core";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  json,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
/** A point in time, stored as `timestamptz` and read as a JS Date. */
const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () =>
  instant("created_at")
    .notNull()
    .$defaultFn(() => new Date());
const updatedAt = () =>
  instant("updated_at")
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date());

// ---------------------------------------------------------------------------
// Authentication. Column keys must match the field names Better Auth expects.
// ---------------------------------------------------------------------------

export const USER_ROLES = ["superadmin", "owner", "member"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** "owner" installed this Nyspero instance; "superadmin" runs the SaaS console. */
  role: text("role", { enum: USER_ROLES }).notNull().default("member"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("accounts_user_id_idx").on(table.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

/** The guided tours each person has already seen (or skipped), so each shows only once. */
export const userTours = pgTable(
  "user_tours",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tour: text("tour").notNull(),
    /** When the person saw or skipped it. */
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.tour] })],
);

// ---------------------------------------------------------------------------
// Businesses
// ---------------------------------------------------------------------------

export const businesses = pgTable("businesses", {
  id: id(),
  /** What admin URLs use instead of the id (/admin/<shortId>); see core's short-id. */
  shortId: text("short_id").notNull().unique(),
  /** Public booking page lives at /<slug>. */
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  /** Optional CUIT of a self-registered commerce (11 digits). */
  cuit: text("cuit"),
  description: text("description"),
  /** IANA time zone. Opening hours are wall-clock times in this zone. */
  timezone: text("timezone").notNull(),
  /** ISO 4217 code. Prices are stored as integers in the currency's minor unit. */
  currency: text("currency").notNull(),
  /** Default language of the public booking page. */
  locale: text("locale").notNull(),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  /** Minutes between offered start times. */
  slotIntervalMin: integer("slot_interval_min").notNull().default(30),
  /** Customers must book at least this many minutes ahead. */
  minNoticeMin: integer("min_notice_min").notNull().default(60),
  /** Customers can book up to this many days ahead. */
  maxAdvanceDays: integer("max_advance_days").notNull().default(30),
  /** Of the free times, how many the booking page hides (percent) to look busier. */
  hiddenSlotsPercent: integer("hidden_slots_percent").notNull().default(0),
  /** Most appointments a day per professional on the booking page; null: no limit. */
  maxDailyAppointments: integer("max_daily_appointments"),
  /** Closed on public holidays unless a holiday is listed in holiday_overrides. */
  closedOnHolidays: boolean("closed_on_holidays").notNull().default(true),
  /**
   * Customers can move or cancel their own appointment (through an AI agent) up to this
   * many minutes before it starts; null means only the business can.
   */
  customerChangeNoticeMin: integer("customer_change_notice_min").default(120),
  /** Booking page accent as "#rrggbb"; null uses Nyspero's. */
  brandColor: text("brand_color"),
  /** Background look of the booking page (see PAGE_THEMES). */
  pageTheme: text("page_theme", { enum: PAGE_THEMES }).notNull().default("soft"),
  /** Which customer details the booking page asks for, plus the business's own questions. */
  bookingForm: jsonb("booking_form").$type<BookingForm>().notNull().default(DEFAULT_BOOKING_FORM),
  /** Whether this business is active; suspended businesses answer 404 on their host. */
  activa: boolean("activa").notNull().default(true),
  /** Filled with made-up services, team, customers and appointments to try Nyspero. */
  sample: boolean("sample").notNull().default(false),
  /** A flow's survey link asks customers to rate their appointment (see lib/surveys.ts). */
  surveyEnabled: boolean("survey_enabled").notNull().default(false),
  /** How long a survey link stays open, counted from when it goes out. */
  surveyValidHours: integer("survey_valid_hours").notNull().default(48),
  /** Link `wa.me` por defecto, o mensajes por Cloud API (plan con WhatsApp Cloud). */
  whatsappMode: text("whatsapp_mode", { enum: WHATSAPP_MODES }).notNull().default("wa_me"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const DOMAIN_STATES = [
  "pendiente_dns",
  "verificando",
  "activo",
  "error",
  "revocado",
] as const;
export type DomainState = (typeof DOMAIN_STATES)[number];

/** Custom hostnames attached to a business (Cloudflare for SaaS, wired in F1b). */
export const domains = pgTable(
  "domains",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** Public hostname in lowercase, without scheme or port. */
    hostname: text("hostname").notNull().unique(),
    esPrincipal: boolean("es_principal").notNull().default(false),
    estado: text("estado", { enum: DOMAIN_STATES }).notNull().default("pendiente_dns"),
    /** State reported by Cloudflare's Custom Hostnames SSL service. */
    sslStatus: text("ssl_status"),
    cfHostnameId: text("cf_hostname_id"),
    verificationRecord: text("verification_record"),
    verifiedAt: instant("verified_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("domains_business_id_idx").on(table.businessId)],
);

/** Users other than the instance owner who can work in a business, and how. */
export const businessMembers = pgTable(
  "business_members",
  {
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: BUSINESS_ROLES }).notNull().default("admin"),
    /** For professionals: the profile whose agenda they see. */
    resourceId: text("resource_id").references((): AnyPgColumn => resources.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.businessId, table.userId] }),
    index("business_members_user_id_idx").on(table.userId),
  ],
);

/** A link that lets someone without an account create one and join a business. */
export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    /** SHA-256 of the token in the link. The token itself is never stored. */
    tokenHash: text("token_hash").notNull(),
    invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: instant("expires_at").notNull(),
    acceptedAt: instant("accepted_at"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("invitations_token_hash_idx").on(table.tokenHash),
    index("invitations_business_id_idx").on(table.businessId),
  ],
);

/** Raw bytes. node-postgres returns a Buffer, PGlite a Uint8Array: both become a Buffer. */
const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (value) => Buffer.from(value),
});

export const IMAGE_KINDS = ["logo", "cover"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/**
 * The business logo and cover photo for the booking page. Kept in the database so they
 * are part of backups and work with several app servers.
 */
export const businessImages = pgTable(
  "business_images",
  {
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: IMAGE_KINDS }).notNull(),
    contentType: text("content_type").notNull(),
    data: bytea("data").notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.businessId, table.kind] })],
);

// ---------------------------------------------------------------------------
// Locations: the places a business works from. Every business has at least one.
// ---------------------------------------------------------------------------

/**
 * A branch of the business, with its own address, opening hours, services and people.
 * All of a business's locations share its time zone, currency and booking rules.
 */
export const locations = pgTable(
  "locations",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    phone: text("phone"),
    /** Inactive locations take no bookings and are hidden from the booking page. */
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("locations_business_id_idx").on(table.businessId)],
);

// ---------------------------------------------------------------------------
// Catalog: what can be booked, and with whom
// ---------------------------------------------------------------------------

export const services = pgTable(
  "services",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /** Groups the booking page's menu ("Cortes", "Barba"…); null: no group. */
    category: text("category"),
    durationMin: integer("duration_min").notNull(),
    /** Minor currency units. Null: price shown as "ask at the business". */
    priceAmount: bigint("price_amount", { mode: "number" }),
    /** What the booking page asks for online, while the business takes payments there. */
    paymentMode: text("payment_mode", { enum: SERVICE_PAYMENT_MODES }).notNull().default("none"),
    /** With `paymentMode` "deposit": how much, in minor units. */
    depositAmount: bigint("deposit_amount", { mode: "number" }),
    /** In person, or on a video call (see lib/calendar-sync.ts). */
    mode: text("mode", { enum: SERVICE_MODES }).notNull().default("in_person"),
    /** Minutes the professional keeps free before and after it. */
    bufferBeforeMin: integer("buffer_before_min").notNull().default(0),
    bufferAfterMin: integer("buffer_after_min").notNull().default(0),
    /** ISO weekdays (1=Monday .. 7=Sunday) when this service can be done; null: all days. */
    availableWeekdays: integer("available_weekdays").array(),
    /** Minimum hours of anticipation to book this service; null or 0: none. */
    minLeadHours: integer("min_lead_hours"),
    /** On the main booking page; otherwise only through the booking links that offer it. */
    listed: boolean("listed").notNull().default(true),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("services_business_id_idx").on(table.businessId)],
);

/**
 * Professionals (or courts, rooms…) customers book with. A business with none takes
 * bookings on its own opening hours, one at a time.
 */
export const resources = pgTable(
  "resources",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    /** Percent of each service and each product they sell that is theirs (commissions). */
    serviceCommission: doublePrecision("service_commission").notNull().default(0),
    productCommission: doublePrecision("product_commission").notNull().default(0),
    /** Most appointments a day on the booking page; null: the business's limit. */
    maxDailyAppointments: integer("max_daily_appointments"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("resources_business_id_idx").on(table.businessId)],
);

/**
 * A professional's photo for the booking page, square and shrunk by the browser. Optional:
 * without one, their initials show.
 */
export const resourcePhotos = pgTable("resource_photos", {
  resourceId: text("resource_id")
    .primaryKey()
    .references(() => resources.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  data: bytea("data").notNull(),
  updatedAt: updatedAt(),
});

/** Which services each professional offers. */
export const resourceServices = pgTable(
  "resource_services",
  {
    resourceId: text("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    serviceId: text("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.resourceId, table.serviceId] }),
    index("resource_services_service_id_idx").on(table.serviceId),
  ],
);

/**
 * Another way into the same agenda (`/<business>/<slug>`), offering some services. It holds no
 * availability of its own: bookings through it take the professionals' time like any other.
 */
export const bookingLinks = pgTable(
  "booking_links",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** The services it offers, in this order; ids of deleted ones are skipped. */
    serviceIds: jsonb("service_ids").$type<string[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("booking_links_business_slug_idx").on(table.businessId, table.slug)],
);

/** Which services each location offers. */
export const locationServices = pgTable(
  "location_services",
  {
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    serviceId: text("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.locationId, table.serviceId] }),
    index("location_services_service_id_idx").on(table.serviceId),
  ],
);

/** Where each professional works. Someone can work in several locations. */
export const resourceLocations = pgTable(
  "resource_locations",
  {
    resourceId: text("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.resourceId, table.locationId] }),
    index("resource_locations_location_id_idx").on(table.locationId),
  ],
);

// ---------------------------------------------------------------------------
// Opening hours
// ---------------------------------------------------------------------------

/**
 * Weekly opening hours as wall-clock times in the business time zone, per location.
 * `resourceId` null: the location's hours. A professional without rows at a location
 * works there on the location's hours.
 */
export const weeklyHours = pgTable(
  "weekly_hours",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    resourceId: text("resource_id").references(() => resources.id, { onDelete: "cascade" }),
    /** 0 = Sunday … 6 = Saturday */
    weekday: integer("weekday").notNull(),
    start: text("start").notNull(),
    end: text("end").notNull(),
  },
  (table) => [index("weekly_hours_business_id_idx").on(table.businessId)],
);

/**
 * Days without bookings: holidays, vacations. A professional's closure applies wherever
 * they work; otherwise `locationId` closes one location, or every one when null.
 */
export const closures = pgTable(
  "closures",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    locationId: text("location_id").references(() => locations.id, { onDelete: "cascade" }),
    resourceId: text("resource_id").references(() => resources.id, { onDelete: "cascade" }),
    /** First and last closed day (inclusive), "YYYY-MM-DD" in the business time zone. */
    date: date("date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    note: text("note"),
    createdAt: createdAt(),
  },
  (table) => [index("closures_business_date_idx").on(table.businessId, table.date)],
);

/**
 * Public holidays where the business does the opposite of `closedOnHolidays`:
 * opens on that holiday when it normally closes on holidays, or the other way round.
 */
export const holidayOverrides = pgTable(
  "holiday_overrides",
  {
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.businessId, table.date] })],
);

// ---------------------------------------------------------------------------
// Customers and appointments
// ---------------------------------------------------------------------------

/** People who booked. No account: identified by email within each business. */
export const customers = pgTable(
  "customers",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** What admin URLs use instead of the id (?customer=<shortId>), unique per business. */
    shortId: text("short_id").notNull(),
    /** Either may be missing, depending on the booking form; never both. */
    email: text("email"),
    phone: text("phone"),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    /** Optional details, asked by the booking form if the business wants them. */
    birthDate: date("birth_date", { mode: "string" }),
    /** An ID number as they write it. */
    document: text("document"),
    gender: text("gender", { enum: GENDERS }),
    /** Private notes for the business ("prefers a fade"), never shown to the customer. */
    notes: text("notes"),
    /** The customer asked not to receive campaigns ("BAJA"); never include them. */
    optOutMessages: boolean("opt_out_messages").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("customers_business_email_idx").on(table.businessId, table.email),
    uniqueIndex("customers_business_short_id_idx").on(table.businessId, table.shortId),
    index("customers_business_phone_idx").on(table.businessId, table.phone),
  ],
);

/**
 * "no_show": it was confirmed and the customer didn't come; it frees the time it had.
 * "pending_payment": booked online and held while the customer pays (see lib/payments.ts).
 * "en_espera" y "en_atencion": el turno está en la sala de espera / siendo atendido.
 * "completado": atención terminada, ya no ocupa el horario.
 */
export const APPOINTMENT_STATUSES = [
  "confirmed",
  "cancelled",
  "no_show",
  "pending_payment",
  "en_espera",
  "en_atencion",
  "completado",
] as const;
/** The ones that take up the time they're booked for. */
export const BUSY_STATUSES = ["confirmed", "pending_payment", "en_espera", "en_atencion"] as const;
export const APPOINTMENT_SOURCES = ["online", "admin", "agent"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/**
 * Service and professional names and the price are copied at booking time, so the
 * history stays right if they are renamed or deleted later.
 */
export const appointments = pgTable(
  "appointments",
  {
    id: id(),
    /** Short code the customer can quote ("K7Q4XM"); unique across the install. */
    code: text("code").notNull(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** Locations with appointments can't be deleted, only made inactive. */
    locationId: text("location_id").references(() => locations.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    resourceId: text("resource_id").references(() => resources.id, { onDelete: "set null" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    status: text("status", { enum: APPOINTMENT_STATUSES }).notNull().default("confirmed"),
    serviceName: text("service_name").notNull(),
    resourceName: text("resource_name"),
    priceAmount: bigint("price_amount", { mode: "number" }),
    /** Taken off the price by a discount code at booking (`giftCardId`). */
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull().default(0),
    giftCardId: text("gift_card_id").references((): AnyPgColumn => giftCards.id, {
      onDelete: "set null",
    }),
    /** Answers to the business's extra questions, with each question as it was asked. */
    answers: jsonb("answers").$type<BookingAnswer[]>().notNull().default([]),
    /** Booking page, the business itself, or an AI agent through MCP (see source_label). */
    source: text("source", { enum: APPOINTMENT_SOURCES }).notNull().default("online"),
    /** For agent bookings: the name of the access key used. */
    sourceLabel: text("source_label"),
    /** The service's mode when it was booked: an online one happens on a video call. */
    mode: text("mode", { enum: SERVICE_MODES }).notNull().default("in_person"),
    /** The video call's link, once the professional's calendar has created it. */
    meetingUrl: text("meeting_url"),
    /** The service's margins when it was booked: the professional is busy during them too. */
    bufferBeforeMin: integer("buffer_before_min").notNull().default(0),
    bufferAfterMin: integer("buffer_after_min").notNull().default(0),
    /** The booking link it came through, and that link's name then; null: the main page. */
    bookingLinkId: text("booking_link_id").references((): AnyPgColumn => bookingLinks.id, {
      onDelete: "set null",
    }),
    bookingLinkName: text("booking_link_name"),
    cancelledAt: instant("cancelled_at"),
    /** Cuándo el cliente se presentó (check-in en sala de espera). */
    checkedInAt: instant("checked_in_at"),
    /** Cuándo empezó la atención. */
    attendedAt: instant("attended_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("appointments_business_starts_idx").on(table.businessId, table.startsAt),
    index("appointments_resource_starts_idx").on(table.resourceId, table.startsAt),
    index("appointments_customer_idx").on(table.customerId),
    index("appointments_location_starts_idx").on(table.locationId, table.startsAt),
    uniqueIndex("appointments_code_idx").on(table.code),
  ],
);

// ---------------------------------------------------------------------------
// Sales: what was charged, how it was paid and who got the tips
// ---------------------------------------------------------------------------

export const SALE_STATUSES = ["paid", "void"] as const;

/**
 * A sale at the counter: appointments charged, products sold… Nyspero records how the
 * customer paid; it doesn't take payments itself. Amounts are in minor currency units.
 * A void sale stays in the history but counts nowhere.
 */
export const sales = pgTable(
  "sales",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** Locations with sales can't be deleted, only made inactive. */
    locationId: text("location_id").references(() => locations.id, { onDelete: "set null" }),
    /** 1, 2, 3… per business, for receipts and for finding a sale. */
    number: integer("number").notNull(),
    /** Walk-in product sales may have no customer. */
    customerId: text("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** Sold to the team or used by the business itself ("ventas internas"). */
    internal: boolean("internal").notNull().default(false),
    /** A discount code used at the counter. */
    giftCardId: text("gift_card_id").references((): AnyPgColumn => giftCards.id, {
      onDelete: "set null",
    }),
    /** Sum of the lines, after each line's discount. */
    subtotal: bigint("subtotal", { mode: "number" }).notNull(),
    /** Discount on the whole sale. */
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull().default(0),
    /** What the customer owes for the sale: subtotal minus discount. Tips come on top. */
    total: bigint("total", { mode: "number" }).notNull(),
    tipAmount: bigint("tip_amount", { mode: "number" }).notNull().default(0),
    note: text("note"),
    status: text("status", { enum: SALE_STATUSES }).notNull().default("paid"),
    soldBy: text("sold_by").references(() => users.id, { onDelete: "set null" }),
    voidedAt: instant("voided_at"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("sales_business_number_idx").on(table.businessId, table.number),
    index("sales_business_created_idx").on(table.businessId, table.createdAt),
    index("sales_customer_idx").on(table.customerId),
  ],
);

/** The lines of a sale, with names and prices copied so history stays right. */
export const saleItems = pgTable(
  "sale_items",
  {
    id: id(),
    saleId: text("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: SALE_ITEM_KINDS }).notNull(),
    /** The appointment charged on this line, if any. */
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "set null",
    }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    /** For a gift card sold: the card. */
    giftCardId: text("gift_card_id").references((): AnyPgColumn => giftCards.id, {
      onDelete: "set null",
    }),
    productId: text("product_id").references((): AnyPgColumn => products.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    /** Who did it, for commissions. */
    resourceId: text("resource_id").references(() => resources.id, { onDelete: "set null" }),
    resourceName: text("resource_name"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: bigint("unit_price", { mode: "number" }).notNull(),
    discountAmount: bigint("discount_amount", { mode: "number" }).notNull().default(0),
    /** quantity × unit price − discount. */
    total: bigint("total", { mode: "number" }).notNull(),
    /** For products: their own commission and IVA when sold, so later changes don't rewrite it. */
    commissionValue: doublePrecision("commission_value"),
    commissionType: text("commission_type", { enum: COMMISSION_TYPES }),
    taxRate: doublePrecision("tax_rate"),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    index("sale_items_sale_idx").on(table.saleId),
    index("sale_items_appointment_idx").on(table.appointmentId),
  ],
);

/** Tips left with a sale, for each professional. */
export const saleTips = pgTable(
  "sale_tips",
  {
    id: id(),
    saleId: text("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    resourceId: text("resource_id").references(() => resources.id, { onDelete: "set null" }),
    resourceName: text("resource_name").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
  },
  (table) => [index("sale_tips_sale_idx").on(table.saleId)],
);

/** How a sale was paid: one row per method, adding up to its total plus tips. */
export const salePayments = pgTable(
  "sale_payments",
  {
    id: id(),
    saleId: text("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    method: text("method", { enum: SALE_PAYMENT_METHODS }).notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** For "deposit": the deposit used. */
    depositId: text("deposit_id").references((): AnyPgColumn => deposits.id, {
      onDelete: "set null",
    }),
    /** For "gift_card": the card whose balance paid. */
    giftCardId: text("gift_card_id").references((): AnyPgColumn => giftCards.id, {
      onDelete: "set null",
    }),
  },
  (table) => [index("sale_payments_sale_idx").on(table.saleId)],
);

// ---------------------------------------------------------------------------
// Products and stock
// ---------------------------------------------------------------------------

/**
 * The business's own lists of categories and brands, so products are filed the same way
 * every time. `key` is what tells entries apart
 * (see core's attributeKey): "Coca-Cola" and "coca cola" can't both exist.
 */
export const productAttributes = pgTable(
  "product_attributes",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PRODUCT_ATTRIBUTE_KINDS }).notNull(),
    name: text("name").notNull(),
    key: text("key").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("product_attributes_business_kind_key_idx").on(
      table.businessId,
      table.kind,
      table.key,
    ),
  ],
);

/** What the business sells or uses: shampoo, wax, a gift box… */
export const products = pgTable(
  "products",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sku: text("sku"),
    categoryId: text("category_id").references(() => productAttributes.id),
    brandId: text("brand_id").references(() => productAttributes.id),
    /** How much it holds, in `unit`: 400 (ml). Both or neither. */
    content: doublePrecision("content"),
    unit: text("unit", { enum: PRODUCT_UNITS }),
    description: text("description"),
    priceAmount: bigint("price_amount", { mode: "number" }).notNull(),
    /** What the team pays for it (internal sales); null: the sale price. */
    internalPriceAmount: bigint("internal_price_amount", { mode: "number" }),
    costAmount: bigint("cost_amount", { mode: "number" }),
    /** Paid to whoever sells it instead of their usual product commission; null: theirs. */
    commissionValue: doublePrecision("commission_value"),
    commissionType: text("commission_type", { enum: COMMISSION_TYPES })
      .notNull()
      .default("percent"),
    /** The price includes this IVA, in percent; null when it doesn't say. */
    taxRate: doublePrecision("tax_rate"),
    forSale: boolean("for_sale").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("products_business_id_idx").on(table.businessId)],
);

/** Units of each product at each location, kept in step with the movements. */
export const productStock = pgTable(
  "product_stock",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    /** May go below zero when something sells before it's entered. */
    quantity: integer("quantity").notNull().default(0),
    /** A warning shows when `quantity` goes down to this; null: no warning here. */
    alertAt: integer("alert_at"),
  },
  (table) => [primaryKey({ columns: [table.productId, table.locationId] })],
);

/** Every change in stock, with what it left: the inventory's history. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: STOCK_MOVEMENT_KINDS }).notNull(),
    /** Units in (+) or out (−). */
    quantity: integer("quantity").notNull(),
    /** Stock at the location right after it. */
    balanceAfter: integer("balance_after").notNull(),
    unitCost: bigint("unit_cost", { mode: "number" }),
    /** The sale that sold (or gave back) it. */
    saleId: text("sale_id").references(() => sales.id, { onDelete: "set null" }),
    /** Both halves of a transfer share it. */
    transferId: text("transfer_id"),
    note: text("note"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [
    index("stock_movements_business_created_idx").on(table.businessId, table.createdAt),
    index("stock_movements_product_idx").on(table.productId, table.createdAt),
  ],
);

/**
 * Discount codes and gift cards with a balance. Uses and balance aren't stored: they come
 * from the appointments and sales that used the card, so voiding or cancelling gives them
 * back on its own.
 */
export const giftCards = pgTable(
  "gift_cards",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** What people type, upper case; unique within the business. */
    code: text("code").notNull(),
    kind: text("kind", { enum: GIFT_CARD_KINDS }).notNull(),
    /** Discount codes: a percentage off… */
    percent: integer("percent"),
    /** …or a fixed amount off. Gift cards: the money on the card. */
    amount: bigint("amount", { mode: "number" }),
    maxUses: integer("max_uses"),
    validFrom: date("valid_from", { mode: "string" }),
    validUntil: date("valid_until", { mode: "string" }),
    /** Who it was sold or given to. */
    customerId: text("customer_id").references(() => customers.id, { onDelete: "set null" }),
    note: text("note"),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("gift_cards_business_code_idx").on(table.businessId, table.code)],
);

/**
 * Money in or out of a location outside of sales: other income, expenses, cash taken out
 * of the drawer and corrections after counting it.
 */
export const cashMovements = pgTable(
  "cash_movements",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    locationId: text("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CASH_MOVEMENT_KINDS }).notNull(),
    /** Positive; for an adjustment, what it adds to (+) or takes from (−) the cash. */
    amount: bigint("amount", { mode: "number" }).notNull(),
    /** Income and expenses: how they were paid. Transfers and adjustments are cash. */
    method: text("method", { enum: PAYMENT_METHODS }).notNull().default("cash"),
    category: text("category"),
    description: text("description"),
    /** Both halves of a transfer between locations share it. */
    transferId: text("transfer_id"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (table) => [index("cash_movements_business_created_idx").on(table.businessId, table.createdAt)],
);

export const DEPOSIT_STATUSES = ["active", "void"] as const;

/**
 * Money a customer leaves in advance ("abonos"), usually for an appointment. It counts as
 * cash flow when received and is used up as a payment when the appointment is charged.
 */
export const deposits = pgTable(
  "deposits",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    locationId: text("location_id").references(() => locations.id, { onDelete: "set null" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "set null",
    }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    method: text("method", { enum: MONEY_METHODS }).notNull(),
    note: text("note"),
    status: text("status", { enum: DEPOSIT_STATUSES }).notNull().default("active"),
    /** The sale it paid for, once used. */
    appliedSaleId: text("applied_sale_id").references(() => sales.id, { onDelete: "set null" }),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    voidedAt: instant("voided_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("deposits_business_created_idx").on(table.businessId, table.createdAt),
    index("deposits_customer_idx").on(table.customerId),
    index("deposits_appointment_idx").on(table.appointmentId),
  ],
);

/**
 * Keys that let an AI agent use a business through its MCP server (/<slug>/mcp). Only a
 * SHA-256 hash of each key is stored; the key itself is shown once, when created.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: API_KEY_KINDS }).notNull(),
    tokenHash: text("token_hash").notNull(),
    /** Last characters of the key, so people can tell their keys apart. */
    hint: text("hint").notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    lastUsedAt: instant("last_used_at"),
  },
  (table) => [
    uniqueIndex("api_keys_token_hash_idx").on(table.tokenHash),
    index("api_keys_business_id_idx").on(table.businessId),
  ],
);

/**
 * Outgoing webhooks a business sets up: when something happens to an appointment, or some
 * time before or after it, Nyspero sends the chosen data to any URL that takes webhooks,
 * signed with the automation's secret.
 */
export const automations = pgTable(
  "automations",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    trigger: text("trigger", { enum: AUTOMATION_TRIGGERS }).notNull(),
    /** Minutes before the start ("before") or after the end ("after"). */
    offsetMin: integer("offset_min").notNull().default(0),
    /** The steps that run when it fires, in order (see AutomationAction). */
    actions: jsonb("actions").$type<AutomationAction[]>().notNull().default([]),
    /** Signs each delivery (X-Nyspero-Signature) so receivers can check it came from here. */
    secret: text("secret").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("automations_business_id_idx").on(table.businessId)],
);

export const WHATSAPP_STATUSES = ["disconnected", "connected", "error"] as const;
export type WhatsappStatus = (typeof WHATSAPP_STATUSES)[number];

/**
 * A business's own WhatsApp Cloud number (BYO WABA). `business_id` null is the legacy
 * install-wide connection, used only when the business has none of its own. Without a
 * connected number, messages go out on the one from the environment, when there is one.
 * The token and app secret are encrypted (see lib/secrets.ts) and never leave the server.
 */
export const whatsappConnections = pgTable(
  "whatsapp_connections",
  {
    id: id(),
    /** Null: legacy connection of the whole installation. */
    businessId: text("business_id").references(() => businesses.id, { onDelete: "cascade" }),
    phoneNumberId: text("phone_number_id").notNull(),
    wabaId: text("waba_id"),
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedAppSecret: text("encrypted_app_secret"),
    /** WhatsApp proves it's calling with this when the webhook is set up. */
    webhookVerifyToken: text("webhook_verify_token").notNull(),
    status: text("status", { enum: WHATSAPP_STATUSES }).notNull().default("disconnected"),
    /** The number and the name WhatsApp reported when it was last verified. */
    phoneNumber: text("phone_number"),
    displayName: text("display_name"),
    lastError: text("last_error"),
    lastConnectedAt: instant("last_connected_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdateFn(() => new Date()),
  },
  (table) => [uniqueIndex("whatsapp_connections_business_id_idx").on(table.businessId)],
);

/**
 * A business's own Mercado Pago account: what customers pay online goes straight to it. The
 * access token is encrypted (see lib/secrets.ts) and never leaves the server. There's one
 * row per business at most.
 */
export const paymentConnections = pgTable(
  "payment_connections",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    /** Who Mercado Pago said the token belongs to, when it was connected. */
    accountId: text("account_id").notNull(),
    accountName: text("account_name"),
    /** Mercado Pago's country code, e.g. MCO for Colombia. */
    siteId: text("site_id").notNull(),
    /** A test account: no real money moves. */
    testMode: boolean("test_mode").notNull().default(false),
    /** Deterministic POS external id (nyspero-{businessId}) used for QR orders. */
    externalPosId: text("external_pos_id"),
    /** Whether the business offers dynamic QR for its online deposits. */
    qrEnabled: boolean("qr_enabled").default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("payment_connections_business_idx").on(table.businessId)],
);

export const ONLINE_PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "cancelled",
  /** The customer gave it up, by cancelling it or by booking something else instead. */
  "abandoned",
  /** Money that arrived too late to keep the time, on its way back to the customer. */
  "refunding",
  "refunded",
] as const;
export type OnlinePaymentStatus = (typeof ONLINE_PAYMENT_STATUSES)[number];

/**
 * What a customer owes to confirm an appointment booked online, from the moment the time is
 * held. Once paid, the money is a deposit of that appointment (`depositId`).
 */
export const onlinePayments = pgTable(
  "online_payments",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "set null",
    }),
    /** Mercado Pago's order; null until it's created, right after the time is held. */
    orderId: text("order_id"),
    checkoutUrl: text("checkout_url"),
    /** Dynamic QR payload (type_response.qr_data) when the order was created with mode "qr". */
    qrData: text("qr_data"),
    amount: bigint("amount", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status", { enum: ONLINE_PAYMENT_STATUSES }).notNull().default("pending"),
    depositId: text("deposit_id").references(() => deposits.id, { onDelete: "set null" }),
    /** When the time stops being held if nothing was paid. */
    expiresAt: instant("expires_at").notNull(),
    /** Last time Mercado Pago was asked about it. */
    checkedAt: instant("checked_at"),
    /** When it stopped waiting unpaid. The order is still watched for a while after. */
    closedAt: instant("closed_at"),
    paidAt: instant("paid_at"),
    refundedAt: instant("refunded_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("online_payments_order_idx").on(table.orderId),
    index("online_payments_status_idx").on(table.status, table.expiresAt),
    index("online_payments_appointment_idx").on(table.appointmentId),
  ],
);

export const EMAIL_STATUSES = ["disconnected", "connected", "error"] as const;

/**
 * The install's own email account, set by its owner: every business sends on it. Without
 * one that's connected, emails go out on the account from the environment, when there is
 * one. The password is encrypted (see lib/secrets.ts) and never leaves the server. There's
 * one row at most.
 */
export const emailConnections = pgTable("email_connections", {
  id: id(),
  provider: text("provider").notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull(),
  username: text("username").notNull(),
  encryptedPassword: text("encrypted_password"),
  fromEmail: text("from_email").notNull(),
  status: text("status", { enum: EMAIL_STATUSES }).notNull().default("disconnected"),
  lastError: text("last_error"),
  lastConnectedAt: instant("last_connected_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const SMS_STATUSES = ["disconnected", "connected", "error"] as const;

/**
 * The install's own Twilio account for text messages, set by its owner: every business
 * sends on it. Without one that's connected, texts go out on the account from the
 * environment, when there is one. The key's secret is encrypted (see lib/secrets.ts) and
 * never leaves the server. There's one row at most.
 */
export const smsConnections = pgTable("sms_connections", {
  id: id(),
  accountSid: text("account_sid").notNull(),
  apiKeySid: text("api_key_sid").notNull(),
  encryptedApiKeySecret: text("encrypted_api_key_secret"),
  /** A number with its country code, or a messaging service (MG…). */
  sender: text("sender").notNull(),
  status: text("status", { enum: SMS_STATUSES }).notNull().default("disconnected"),
  lastError: text("last_error"),
  lastConnectedAt: instant("last_connected_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** "skipped": not sent because the step or the appointment no longer applies. */
export const DELIVERY_STATUSES = ["pending", "sent", "failed", "skipped"] as const;

/**
 * Every send an automation makes: the queue the sender works through (with retries) and
 * the history shown to the business. `dedupeKey` keeps a reminder from going out twice.
 */
export const automationDeliveries = pgTable(
  "automation_deliveries",
  {
    id: id(),
    automationId: text("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "set null",
    }),
    /** The step of the automation this send belongs to. */
    actionId: text("action_id"),
    dedupeKey: text("dedupe_key"),
    event: text("event").notNull(),
    /** `json`, not `jsonb`, so fields keep the order the business chose. */
    payload: json("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: DELIVERY_STATUSES }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: instant("next_attempt_at").notNull(),
    responseStatus: integer("response_status"),
    error: text("error"),
    sentAt: instant("sent_at"),
    /** The provider's id for the message, and how far it got: sent, delivered, read or failed. */
    messageId: text("message_id"),
    messageStatus: text("message_status"),
    /** What the provider charged for the message, once it says. */
    cost: numeric("cost", { precision: 12, scale: 6 }),
    costCurrency: text("cost_currency"),
    /** The step's kind when it was queued: webhook, whatsapp, email or sms. */
    channel: text("channel"),
    /** For a message: whether it went out on the business's own account or the install's. */
    account: text("account", { enum: ["own", "default"] }),
    /** What a message on the install's account counted for, when the install says (see meter). */
    charge: numeric("charge", { precision: 12, scale: 6 }),
    chargeCurrency: text("charge_currency"),
    /** When the provider was last asked about the message, so it isn't asked every minute. */
    messageCheckedAt: instant("message_checked_at"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("automation_deliveries_dedupe_idx").on(table.dedupeKey),
    index("automation_deliveries_message_id_idx").on(table.messageId),
    index("automation_deliveries_due_idx").on(table.status, table.nextAttemptAt),
    index("automation_deliveries_automation_idx").on(table.automationId, table.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Campaigns to customers ("Mensajes"): wa.me links or approved WhatsApp templates.
// ---------------------------------------------------------------------------

export const MESSAGE_CHANNELS = ["wa_me", "whatsapp"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const MESSAGE_CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "sending",
  "sent",
  "cancelled",
] as const;
export type MessageCampaignStatus = (typeof MESSAGE_CAMPAIGN_STATUSES)[number];

export const MESSAGE_DELIVERY_STATUSES = ["pending", "ready", "sent", "failed", "skipped"] as const;
export type MessageDeliveryStatus = (typeof MESSAGE_DELIVERY_STATUSES)[number];

/** Filtros sobre turnos del negocio; al menos uno se exige al crear una campaña. */
export type MessageSegment = {
  serviceId?: string | null;
  from?: string | null;
  to?: string | null;
  status?: AppointmentStatus | null;
};

export const messageCampaigns = pgTable(
  "message_campaigns",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    channel: text("channel", { enum: MESSAGE_CHANNELS }).notNull(),
    /** Filtros de servicio, rango de fechas y estado de los turnos. */
    segment: json("segment").$type<MessageSegment>().notNull(),
    message: text("message").notNull(),
    /** Primer paso del asistente: qué se quiere anunciar (validado en la ruta). */
    reason: text("reason"),
    /** Approved template to send with when `channel` is "whatsapp". */
    templateName: text("template_name"),
    /** Language the template was approved in (es_AR by default). */
    language: text("language").notNull().default("es_AR"),
    status: text("status", { enum: MESSAGE_CAMPAIGN_STATUSES }).notNull().default("scheduled"),
    scheduledAt: instant("scheduled_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("message_campaigns_business_id_idx").on(table.businessId, table.createdAt),
    index("message_campaigns_due_idx").on(table.status, table.scheduledAt),
  ],
);

/**
 * One row per customer in a campaign. dedupeKey (msg:{campaignId}:{customerId}) keeps a
 * customer from getting the same campaign twice; wa_me_url is a ready link, never sent by us.
 */
export const messageDeliveries = pgTable(
  "message_deliveries",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    campaignId: text("campaign_id")
      .notNull()
      .references(() => messageCampaigns.id, { onDelete: "cascade" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "set null",
    }),
    channel: text("channel", { enum: MESSAGE_CHANNELS }).notNull(),
    recipient: text("recipient").notNull(),
    renderedText: text("rendered_text").notNull(),
    waMeUrl: text("wa_me_url"),
    /** Id devuelto por WhatsApp Cloud al enviar la plantilla. */
    messageId: text("message_id"),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status", { enum: MESSAGE_DELIVERY_STATUSES }).notNull().default("pending"),
    error: text("error"),
    sentAt: instant("sent_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("message_deliveries_dedupe_idx").on(table.dedupeKey),
    index("message_deliveries_campaign_idx").on(table.campaignId, table.createdAt),
    index("message_deliveries_status_idx").on(table.status, table.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Notifications to the phone apps.
// ---------------------------------------------------------------------------

/**
 * A phone that may receive push notifications: the token Apple or Google gave the app, tied
 * to the session it was registered with, so signing out (or the session ending) stops it.
 */
export const devices = pgTable(
  "devices",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["ios", "android"] }).notNull(),
    token: text("token").notNull(),
    /** Apple's gateway for the token: "sandbox" for development builds. */
    environment: text("environment", { enum: ["production", "sandbox"] })
      .notNull()
      .default("production"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("devices_token_idx").on(table.token),
    index("devices_user_id_idx").on(table.userId),
  ],
);

/**
 * Something a person should know about, such as a booking made, moved or cancelled: what the
 * apps list and count as unread, whether or not a push reached a phone.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id").references(() => appointments.id, {
      onDelete: "cascade",
    }),
    kind: text("kind", {
      enum: ["appointment_booked", "appointment_rescheduled", "appointment_cancelled"],
    }).notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    readAt: instant("read_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("notifications_user_created_idx").on(table.userId, table.createdAt),
    index("notifications_user_unread_idx").on(table.userId, table.readAt),
  ],
);

/**
 * One survey per appointment: the short link a flow sends once it ends and, when the
 * customer answers, their rating and comment. The customer is the appointment's.
 */
export const surveys = pgTable(
  "surveys",
  {
    id: id(),
    /** The link's code, /e/<code>: random, so links can't be guessed. */
    code: text("code").notNull().unique(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id")
      .notNull()
      .unique()
      .references(() => appointments.id, { onDelete: "cascade" }),
    /** When a flow sent the link; null while the step waits (or if it was never sent). */
    sentAt: instant("sent_at"),
    /** Set when it's sent: sent_at plus the business's survey_valid_hours. */
    expiresAt: instant("expires_at"),
    /** 1 to 5 stars; null until answered. */
    rating: integer("rating"),
    comment: text("comment"),
    answeredAt: instant("answered_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("surveys_business_answered_idx").on(table.businessId, table.answeredAt),
    index("surveys_business_sent_idx").on(table.businessId, table.sentAt),
  ],
);

// ---------------------------------------------------------------------------
// Calendars people connect, where their appointments are copied (lib/calendar-sync.ts).
// ---------------------------------------------------------------------------

export const CALENDAR_PROVIDERS = ["google"] as const;
/** "disconnected": the provider stopped accepting the stored grant; it takes connecting again. */
export const CALENDAR_CONNECTION_STATUSES = ["connected", "disconnected"] as const;

/**
 * A person's own calendar account. The tokens are encrypted (see lib/secrets.ts) and never
 * leave the server. One per person and provider.
 */
export const calendarConnections = pgTable(
  "calendar_connections",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: CALENDAR_PROVIDERS }).notNull().default("google"),
    /** The provider's id for the account, and its address as shown to the person. */
    accountId: text("account_id").notNull(),
    accountEmail: text("account_email"),
    encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
    encryptedAccessToken: text("encrypted_access_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    status: text("status", { enum: CALENDAR_CONNECTION_STATUSES }).notNull().default("connected"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("calendar_connections_user_provider_idx").on(table.userId, table.provider),
  ],
);

/**
 * One business whose appointments go to a connection: a calendar of its own in the person's
 * account, named after the business.
 */
export const calendarTargets = pgTable(
  "calendar_targets",
  {
    id: id(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => calendarConnections.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    /** The calendar created in the person's account; null until it exists. */
    externalCalendarId: text("external_calendar_id"),
    /** The name it was given, so it follows the business when it's renamed. */
    calendarName: text("calendar_name"),
    /** Owners and admins: only these professionals' appointments; null: everyone's. */
    resourceIds: jsonb("resource_ids").$type<string[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("calendar_targets_connection_business_idx").on(
      table.connectionId,
      table.businessId,
    ),
    index("calendar_targets_business_idx").on(table.businessId),
  ],
);

/** An appointment's copy in one calendar, and whether that copy is behind. */
export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: id(),
    targetId: text("target_id")
      .notNull()
      .references(() => calendarTargets.id, { onDelete: "cascade" }),
    appointmentId: text("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    externalEventId: text("external_event_id"),
    /**
     * This copy carries the video call and invites the customer, so the provider tells them
     * when it moves or goes away.
     */
    withGuest: boolean("with_guest").notNull().default(false),
    /** What was last written ("<starts>|<ends>|<hash>"), to skip writes that change nothing. */
    syncedHash: text("synced_hash"),
    /** When the copy has to be written again; null: it's up to date. */
    dueAt: instant("due_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("calendar_events_target_appointment_idx").on(table.targetId, table.appointmentId),
    index("calendar_events_appointment_idx").on(table.appointmentId),
    index("calendar_events_due_idx").on(table.dueAt),
  ],
);

// ---------------------------------------------------------------------------
// SaaS comercial (F2): planes, suscripciones, uso y auditoría superadmin
// ---------------------------------------------------------------------------

export const PLAN_CODES = ["trial", "basico", "pro", "enterprise"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

/** Catálogo de planes, con precios en centavos de ARS (minor units). */
export const plans = pgTable("plans", {
  id: id(),
  codigo: text("codigo", { enum: PLAN_CODES }).notNull().unique(),
  nombre: text("nombre").notNull(),
  /** Minor units (centavos ARS); 0 en trial y en la prueba interna. */
  precioMensualARS: bigint("precio_mensual_ars", { mode: "number" }).notNull().default(0),
  /** Null: sin límite. */
  maxProfesionales: integer("max_profesionales"),
  /** Null: sin límite. */
  maxTurnosMes: integer("max_turnos_mes"),
  dominioPropio: boolean("dominio_propio").notNull().default(false),
  whatsappCloud: boolean("whatsapp_cloud").notNull().default(false),
  googleCalendar: boolean("google_calendar").notNull().default(false),
  activo: boolean("activo").notNull().default(true),
});

export const SUBSCRIPTION_STATES = ["trial", "activa", "morosa", "cancelada"] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

/** Suscripción de cada comercio; los comercios previos reciben trial al primer acceso. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    businessId: text("business_id")
      .notNull()
      .unique()
      .references(() => businesses.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id),
    estado: text("estado", { enum: SUBSCRIPTION_STATES }).notNull().default("trial"),
    trialHasta: instant("trial_hasta"),
    proximoCobro: instant("proximo_cobro"),
    /** Referencia del cobro; F3 la llena Mercado Pago (id de la orden). */
    paymentReference: text("payment_reference"),
    /** Clave de idempotencia enviada a Mercado Pago (external_reference). */
    checkoutReference: text("checkout_reference"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("subscriptions_plan_id_idx").on(table.planId)],
);

/** Contadores mensuales de uso por comercio (período "YYYY-MM"). */
export const usageCounters = pgTable(
  "usage_counters",
  {
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    periodo: text("periodo").notNull(),
    turnosCreados: integer("turnos_creados").notNull().default(0),
    avisosEnviados: integer("avisos_enviados").notNull().default(0),
  },
  (table) => [
    uniqueIndex("usage_counters_business_periodo_idx").on(table.businessId, table.periodo),
  ],
);

/** Eventos de webhook de Mercado Pago ya procesados: evita activar dos veces una suscripción. */
export const subscriptionWebhookEvents = pgTable(
  "subscription_webhook_events",
  {
    paymentReference: text("payment_reference").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    planId: text("plan_id").notNull(),
    eventId: text("event_id"),
    createdAt: createdAt(),
  },
  (table) => [index("subscription_webhook_events_business_id_idx").on(table.businessId)],
);

/** Registro de las acciones de la consola superadmin. */
export const superadminAudit = pgTable(
  "superadmin_audit",
  {
    id: id(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    accion: text("accion").notNull(),
    /** Se guarda aunque el comercio se dé de baja. */
    targetBusinessId: text("target_business_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (table) => [
    index("superadmin_audit_created_at_idx").on(table.createdAt),
    index("superadmin_audit_target_business_idx").on(table.targetBusinessId),
  ],
);

export type Plan = typeof plans.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type UsageCounter = typeof usageCounters.$inferSelect;
export type SuperadminAudit = typeof superadminAudit.$inferSelect;

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type Location = typeof locations.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Resource = typeof resources.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type Sale = typeof sales.$inferSelect;
export type Deposit = typeof deposits.$inferSelect;
export type PaymentConnection = typeof paymentConnections.$inferSelect;
export type OnlinePayment = typeof onlinePayments.$inferSelect;
export type GiftCard = typeof giftCards.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Automation = typeof automations.$inferSelect;
export type AutomationDelivery = typeof automationDeliveries.$inferSelect;
export type MessageCampaign = typeof messageCampaigns.$inferSelect;
export type MessageDelivery = typeof messageDeliveries.$inferSelect;
export type WhatsappConnection = typeof whatsappConnections.$inferSelect;
export type EmailConnection = typeof emailConnections.$inferSelect;
export type SmsConnection = typeof smsConnections.$inferSelect;
export type Device = typeof devices.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type Survey = typeof surveys.$inferSelect;
export type BookingLink = typeof bookingLinks.$inferSelect;
export type CalendarConnection = typeof calendarConnections.$inferSelect;
export type CalendarTarget = typeof calendarTargets.$inferSelect;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
