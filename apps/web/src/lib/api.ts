import type {
  ApiKeyKind,
  AutomationAction,
  AutomationTrigger,
  BookingAnswer,
  BookingForm,
  CommissionType,
  Gender,
  GiftCardKind,
  MoneyMethod,
  PageTheme,
  ProductAttributeKind,
  ProductUnit,
  SaleItemKind,
  SalePaymentMethod,
  ServiceMode,
  ServicePaymentMode,
  StockMovementKind,
} from "@nyspero/core";

/** Error returned by the Nyspero API or by Better Auth, normalized to a lowercase code. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, code: string, fields: Record<string, string> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
};

export async function api<T>(path: string, { method = "GET", body, headers }: RequestOptions = {}) {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Nyspero: { error: { code, fields } }. Better Auth: { code: "INVALID_EMAIL_OR_PASSWORD" }.
    const code = String(data?.error?.code ?? data?.code ?? "unknown_error").toLowerCase();
    throw new ApiError(res.status, code, data?.error?.fields);
  }
  return data as T;
}

export type User = {
  id: string;
  name: string;
  email: string;
  role: "superadmin" | "owner" | "member";
};

/** How the signed-in user works in a business. */
export type BusinessAccess = {
  role: "owner" | "admin" | "professional";
  /** For professionals: their own profile, whose agenda they see. */
  resourceId: string | null;
};

export type Business = {
  id: string;
  /** What admin URLs use instead of the id: /admin/<shortId>. */
  shortId: string;
  slug: string;
  name: string;
  description: string | null;
  timezone: string;
  currency: string;
  locale: "es" | "en";
  phone: string | null;
  email: string | null;
  address: string | null;
  slotIntervalMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  /** Of the free times, how many the booking page hides (percent) to look busier. */
  hiddenSlotsPercent: number;
  /** Most appointments a day per professional on the booking page; null: no limit. */
  maxDailyAppointments: number | null;
  /** Follows the time zone: holidays and the default phone country come from it. */
  country: string | null;
  /** The logo uploaded in Settings → Booking page, or null. */
  logoUrl: string | null;
  closedOnHolidays: boolean;
  /** Customers can change or cancel (through an AI agent) up to this many minutes before; null: never. */
  customerChangeNoticeMin: number | null;
  /** Booking page colours, "#rrggbb"; null is the default look. */
  brandColor: string | null;
  pageTheme: PageTheme;
  /** Cómo llegan los avisos de WhatsApp: wa.me por defecto o Cloud API. */
  whatsappMode: "wa_me" | "cloud_api";
  bookingForm: BookingForm;
  /** Made-up data to try Nyspero with (see "Try a sample"). */
  sample: boolean;
  access: BusinessAccess;
  createdAt: string;
};

export type HolidaySettings = {
  /** The country of the business's time zone; null for zones like UTC. */
  country: string | null;
  closedOnHolidays: boolean;
  holidays: { date: string; name: string; closed: boolean }[];
};

/** "no_show": the customer didn't come; it frees the time it had. */
export type AppointmentStatus =
  | "confirmed"
  | "cancelled"
  | "no_show"
  | "pending_payment"
  | "en_espera"
  | "en_atencion"
  | "completado";

export type Service = {
  id: string;
  name: string;
  description: string | null;
  /** Groups the booking page's menu; null: no group. */
  category: string | null;
  durationMin: number;
  priceAmount: number | null;
  /** What the booking page asks for online; always "none" until payments are connected. */
  paymentMode: ServicePaymentMode;
  /** With `paymentMode` "deposit": how much. */
  depositAmount: number | null;
  /** In person, or on a video call made by the professional's connected calendar. */
  mode: ServiceMode;
  /** Minutes the professional keeps free before and after it. */
  bufferBeforeMin: number;
  bufferAfterMin: number;
  /** On the main booking page; otherwise only through the booking links that offer it. */
  listed: boolean;
  active: boolean;
  /** Locations that offer it. */
  locationIds: string[];
  /** ISO weekdays (1=Monday..7=Sunday) when it can be done; null = every day. */
  availableWeekdays: number[] | null;
  /** Minimum hours of notice before an appointment; null or 0 = none. */
  minLeadHours: number | null;
};

export type Professional = {
  id: string;
  name: string;
  active: boolean;
  serviceIds: string[];
  /** Locations they work at. */
  locationIds: string[];
  hasOwnHours: boolean;
  /** Their photo for the booking page, or null (their initials show). */
  photoUrl: string | null;
  /** Percent of the services and products they sell that is theirs. */
  serviceCommission: number;
  productCommission: number;
  /** Most appointments a day on the booking page; null: the business's limit. */
  maxDailyAppointments: number | null;
};

/** A place the business works from, with what it offers and who works there. */
export type Location = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  active: boolean;
  serviceIds: string[];
  resourceIds: string[];
  /** Appointments booked there: a location with history can't be deleted. */
  appointmentCount: number;
};

export type WeeklyRange = { weekday: number; start: string; end: string };

/** Closed from `date` to `endDate`, both included. */
export type Closure = {
  id: string;
  date: string;
  endDate: string;
  /** One location; null with no professional closes every location. */
  locationId: string | null;
  resourceId: string | null;
  note: string | null;
};

/** Booking page, the business's own people, or an AI agent through MCP. */
export type AppointmentSource = "online" | "admin" | "agent";

export type Appointment = {
  id: string;
  code: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  locationId: string | null;
  locationName: string | null;
  serviceId: string | null;
  serviceName: string;
  resourceId: string | null;
  resourceName: string | null;
  priceAmount: number | null;
  source: AppointmentSource;
  /** For agent bookings: the name of the access key used. */
  sourceLabel: string | null;
  mode: ServiceMode;
  /** An online appointment's video call, once the professional's calendar made it. */
  meetingUrl: string | null;
  /** The booking link it came through (its name when booked); null: the main page or the team. */
  bookingLinkName: string | null;
  createdAt: string;
  cancelledAt: string | null;
  answers: BookingAnswer[];
  /** Taken off by the discount code used to book it (`giftCode`). */
  discountAmount: number;
  giftCode: string | null;
  /** The sale that charged it, if it was charged. */
  sale: { id: string; number: number } | null;
  /** Deposits left for it and not used yet. */
  depositAmount: number;
  customer: {
    id: string;
    shortId: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  };
};

export type PublicBusiness = Pick<
  Business,
  | "name"
  | "slug"
  | "description"
  | "timezone"
  | "currency"
  | "locale"
  | "phone"
  | "email"
  | "address"
  | "maxAdvanceDays"
  | "brandColor"
  | "pageTheme"
  | "bookingForm"
> & {
  /** Country of the business, for the default calling code of the phone input. */
  country: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
};

export type PublicCatalog = {
  business: PublicBusiness;
  /** The booking link the page was opened through; null for the main page. */
  link: { slug: string; name: string; description: string | null } | null;
  services: Omit<Service, "active" | "locationIds">[];
  professionals: { id: string; name: string; photoUrl: string | null; serviceIds: string[] }[];
  /** Locations taking bookings, with what each offers and who works there. */
  locations: PublicLocation[];
};

export type PublicLocation = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  serviceIds: string[];
  professionalIds: string[];
};

export type BookedAppointment = {
  id: string;
  /** Short code the customer can quote, e.g. "K7Q4XM". */
  code: string;
  status: AppointmentStatus;
  date: string;
  time: string;
  startsAt: string;
  endsAt: string;
  serviceName: string;
  resourceName: string | null;
  priceAmount: number | null;
  discountAmount: number;
  currency: string;
  location: { name: string; address: string | null };
  mode: ServiceMode;
  /** An online appointment's video call; null until it's made. */
  meetingUrl: string | null;
};

/** Another way into the business's agenda: `/<business>/<slug>`, with its own services. */
export type BookingLink = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  serviceIds: string[];
  active: boolean;
  createdAt: string;
};

/** The signed-in person's connected calendar, and which businesses go to it. */
export type CalendarOverview = {
  /** Whether this install can connect calendars at all. */
  available: boolean;
  connection: {
    provider: "google";
    email: string | null;
    /** "disconnected": Google stopped accepting the access; it takes connecting again. */
    status: "connected" | "disconnected";
    connectedAt: string;
  } | null;
  businesses: {
    id: string;
    name: string;
    role: BusinessAccess["role"];
    enabled: boolean;
    /** Owners and admins: whose appointments; null: everyone's. */
    resourceIds: string[] | null;
    /** Appointments Google hasn't taken yet. */
    failing: number;
    /** Owners and admins: who they can choose from. */
    professionals: { id: string; name: string }[];
  }[];
};

/** What booking returns: `payment` is set when the customer has to pay to confirm it. */
export type BookingResult = {
  appointment: BookedAppointment;
  payment: {
    id: string;
    checkoutUrl: string | null;
    amount: number;
    /** Payload of the dynamic Mercado Pago QR, when the business charges with QR. */
    qrData?: string | null;
  } | null;
};

/** How a payment stands, for the page waiting for it. */
export type PaymentState = {
  payment: {
    id: string;
    status: "pending" | "paid" | "failed" | "cancelled" | "abandoned" | "refunding" | "refunded";
    amount: number;
    currency: string;
    expiresAt: string;
    /** To go back to paying, while it can still be paid. */
    checkoutUrl: string | null;
    /** Payload of the dynamic Mercado Pago QR, while the order is pending. */
    qrData?: string | null;
  };
  appointment: BookedAppointment | null;
};

/** Settings → Payments: the business's Mercado Pago account, never its token. */
export type PaymentOverview = {
  connection: {
    accountId: string;
    accountName: string | null;
    siteId: string;
    /** A test account: no real money moves. */
    testMode: boolean;
    /** Whether new deposits are charged with a dynamic QR instead of Checkout Pro. */
    qrEnabled?: boolean;
    /** Deterministic POS of the business, created when QR is enabled. */
    qrPosId?: string | null;
    updatedAt: string;
  } | null;
  /** Where Mercado Pago can send its notifications. */
  webhookUrl: string;
  /** Payments that came too late to keep their time, sent back to the customer. */
  refunds: {
    id: string;
    amount: number;
    currency: string;
    status: "refunding" | "refunded";
    refundedAt: string | null;
    code: string | null;
    firstName: string | null;
    lastName: string | null;
  }[];
};

export type Sale = {
  id: string;
  /** 1, 2, 3… per business. */
  number: number;
  status: "paid" | "void";
  internal: boolean;
  locationId: string | null;
  locationName: string | null;
  subtotal: number;
  discountAmount: number;
  total: number;
  tipAmount: number;
  note: string | null;
  createdAt: string;
  voidedAt: string | null;
  soldByName: string | null;
  customer: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
  } | null;
  items: {
    id: string;
    kind: SaleItemKind;
    appointmentId: string | null;
    serviceId: string | null;
    giftCardId: string | null;
    productId: string | null;
    name: string;
    resourceId: string | null;
    resourceName: string | null;
    quantity: number;
    unitPrice: number;
    discountAmount: number;
    total: number;
    /** Products: the IVA their price included when sold, in percent. */
    taxRate: number | null;
  }[];
  tips: { id: string; resourceId: string | null; resourceName: string; amount: number }[];
  payments: {
    id: string;
    method: SalePaymentMethod;
    amount: number;
    depositId: string | null;
    giftCardId: string | null;
  }[];
};

/** Something the business sells or uses, with its stock at each location. */
export type Product = {
  id: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  brandId: string | null;
  /** How much it holds, in `unit`: 400 (ml); both or neither. */
  content: number | null;
  unit: ProductUnit | null;
  description: string | null;
  priceAmount: number;
  internalPriceAmount: number | null;
  costAmount: number | null;
  /** A percent, or for "fixed" an amount per unit in minor units; null: the seller's own. */
  commissionValue: number | null;
  commissionType: CommissionType;
  /** The price includes this IVA, in percent. */
  taxRate: number | null;
  forSale: boolean;
  active: boolean;
  /** Units by location id. */
  stock: Record<string, number>;
  /** Where a warning shows, by location id: at this many units or fewer. */
  alerts: Record<string, number>;
};

/** An entry of the business's categories or brands, with how many products use it. */
export type ProductAttribute = {
  id: string;
  kind: ProductAttributeKind;
  /** "Cuidado capilar", "Pantene". */
  name: string;
  products: number;
  createdAt: string;
};

export type StockMovement = {
  id: string;
  kind: StockMovementKind;
  quantity: number;
  balanceAfter: number;
  unitCost: number | null;
  note: string | null;
  createdAt: string;
  productId: string;
  productName: string;
  locationId: string;
  locationName: string;
  sale: { id: string; number: number } | null;
  createdByName: string | null;
};

/** A discount code or a gift card with a balance, with how it was used. */
export type GiftCard = {
  id: string;
  code: string;
  kind: GiftCardKind;
  percent: number | null;
  amount: number | null;
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
  note: string | null;
  active: boolean;
  createdAt: string;
  uses: number;
  spent: number;
  /** Gift cards: what's left on it. */
  remaining: number | null;
  state: "active" | "inactive" | "scheduled" | "expired" | "used_up" | "spent";
  customer: { id: string; firstName: string; lastName: string } | null;
};

/** Money a customer left in advance ("abono"). */
export type Deposit = {
  id: string;
  amount: number;
  method: MoneyMethod;
  note: string | null;
  status: "active" | "void";
  createdAt: string;
  voidedAt: string | null;
  appointmentId: string | null;
  appointmentCode: string | null;
  locationId: string | null;
  locationName: string | null;
  /** The sale it paid for, once used. */
  appliedSale: { id: string; number: number } | null;
  customer: { id: string; firstName: string; lastName: string };
};

/** A row of the customer list. */
export type CustomerSummary = {
  id: string;
  /** What links use instead of the id: ?customer=<shortId>. */
  shortId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  /** Optional details, asked on the booking form if the business wants. */
  birthDate: string | null;
  document: string | null;
  gender: Gender | null;
  /** Private notes; only admins get them. */
  notes: string | null;
  createdAt: string;
  /** Confirmed appointments, past and upcoming. */
  visits: number;
  lastVisit: string | null;
  nextVisit: string | null;
};

export type Customer = Omit<CustomerSummary, "visits" | "lastVisit" | "nextVisit"> & {
  updatedAt: string;
};

export type CustomerAppointment = {
  id: string;
  code: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  serviceName: string;
  resourceName: string | null;
  priceAmount: number | null;
  answers: BookingAnswer[];
  source: AppointmentSource;
};

export type Member = {
  userId: string;
  name: string;
  email: string;
  role: "admin" | "professional";
  resourceId: string | null;
  resourceName: string | null;
};
export type PendingInvitation = { id: string; email: string; expiresAt: string; createdAt: string };

/** An access key for the business's MCP server; the key itself is only shown once. */
export type ApiKey = {
  id: string;
  name: string;
  kind: ApiKeyKind;
  /** Last characters of the key. */
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  createdByName: string | null;
};

export type AutomationDelivery = {
  id: string;
  /** The step of the flow it belongs to. */
  actionId: string | null;
  event: string;
  payload: Record<string, unknown>;
  /** "skipped": the appointment was cancelled while it waited, or the step was removed. */
  status: "pending" | "sent" | "failed" | "skipped";
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
  /** When a pending send goes out (again). */
  nextAttemptAt: string;
  /** How far a message got: sent, delivered, read or failed. */
  messageStatus: string | null;
  /** What the provider charged for the message, once it says, e.g. "0.059200". */
  cost: string | null;
  costCurrency: string | null;
};

/** A send in the install's log: any business's flow, with what it was about. */
export type DeliveryLogEntry = AutomationDelivery & {
  automationId: string;
  automationName: string;
  channel: "webhook" | "whatsapp" | "email" | "sms" | null;
  /** Whether a message went out on the business's own account or the install's. */
  account: "own" | "default" | null;
  /** What a message on the install's account counted for. */
  charge: string | null;
  chargeCurrency: string | null;
  business: { id: string; name: string; timezone: string };
  appointment: { code: string } | null;
  customer: { firstName: string; lastName: string } | null;
};

export type DeliveryLog = {
  deliveries: DeliveryLogEntry[];
  /** This page, from 1, and how many sends a page holds; `totals.sends` says how many in all. */
  page: number;
  pageSize: number;
  totals: { sends: number; failed: number; charged: { currency: string; amount: string }[] };
};

/** A WhatsApp number (the install's or one business's). Tokens never come back. */
export type WhatsappConnection = {
  id: string;
  businessId?: string | null;
  phoneNumberId: string;
  wabaId: string | null;
  status: "disconnected" | "connected" | "error";
  phoneNumber: string | null;
  displayName: string | null;
  lastError: string | null;
  lastConnectedAt: string | null;
  hasAccessToken: boolean;
  hasAppSecret?: boolean;
  webhookUrl: string;
  webhookVerifyToken: string;
};

/** WhatsApp Cloud API credentials of one business; the permanent token is never returned. */
export type WhatsappBusinessConnectionInput = {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
};

/** Business-scoped WhatsApp Cloud API status, including the webhook for its connection. */
export type BusinessWhatsappOverview = {
  active: "own" | "default" | null;
  connection: WhatsappConnection | null;
  error?: string | null;
};

/** Which number messages go out on, and the one from the environment, if any. */
export type WhatsappOverview = {
  active: "own" | "default" | null;
  default: { phoneNumber: string | null; displayName: string | null } | null;
  connection: WhatsappConnection | null;
};

/** The install's own email account. The password never comes back. */
export type EmailConnection = {
  id: string;
  provider: string;
  host: string;
  port: number;
  username: string;
  fromEmail: string;
  status: "disconnected" | "connected" | "error";
  lastError: string | null;
  lastConnectedAt: string | null;
  hasPassword: boolean;
};

/** Which account emails go out on, and the address from the environment, if any. */
export type EmailOverview = {
  active: "own" | "default" | null;
  default: string | null;
  connection: EmailConnection | null;
};

/** The install's own Twilio account. The key's secret never comes back. */
export type SmsConnection = {
  id: string;
  accountSid: string;
  apiKeySid: string;
  /** A number with its country code, or a messaging service (MG…). */
  sender: string;
  status: "disconnected" | "connected" | "error";
  lastError: string | null;
  lastConnectedAt: string | null;
  hasApiKeySecret: boolean;
};

/** Which account texts go out on, and the environment's sender, if any. */
export type SmsOverview = {
  active: "own" | "default" | null;
  default: string | null;
  connection: SmsConnection | null;
};

/** How a customer campaign reaches people: a prefilled wa.me link or WhatsApp Cloud API. */
export type MessageChannel = "wa_me" | "whatsapp";
export type MessageCampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "cancelled";
export type MessageDeliveryStatus = "pending" | "ready" | "sent" | "failed" | "skipped";

/** Appointment filters that pick the campaign's recipients. Empty fields mean "any". */
export type MessageSegment = {
  serviceId?: string | null;
  from?: string | null;
  to?: string | null;
  status?: AppointmentStatus | null;
};

export type MessageRecipient = {
  customerId: string;
  name: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  lastAppointment?: {
    id: string;
    code: string;
    /** Date and time in the business's timezone, when provided by the API. */
    date?: string | null;
    time?: string | null;
    /** ISO timestamp of the appointment, as returned by the campaigns preview. */
    startsAt?: string | null;
    serviceName: string;
    status?: AppointmentStatus | null;
  } | null;
};

export type MessageCampaign = {
  id: string;
  businessId: string;
  name: string;
  channel: MessageChannel;
  /** Motivo elegido al crear la campaña, cuando el backend lo guarda. */
  reason?: MessageReason | null;
  /** Approved WhatsApp template used when channel is "whatsapp". */
  templateName?: string | null;
  /** Template language, e.g. "es_AR". */
  language?: string | null;
  segment: MessageSegment;
  message: string;
  status: MessageCampaignStatus;
  scheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Included by the API when available. */
  deliveryCount?: number;
};

export type MessageDelivery = {
  id: string;
  businessId: string;
  campaignId: string;
  customerId: string;
  appointmentId: string | null;
  channel: MessageChannel;
  recipient: string;
  renderedText: string;
  waMeUrl: string | null;
  /** Provider message id, once WhatsApp Cloud API accepted the send. */
  messageId?: string | null;
  status: MessageDeliveryStatus;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Customer name, when the API includes it. */
  customerName?: string | null;
};

/** Motivo de la campaña, para sugerir el texto inicial y guardar el contexto. */
export type MessageReason = "special_service" | "vacations" | "other";

export type MessageCreateInput = {
  name: string;
  channel: MessageChannel;
  /** Required when channel is "whatsapp": name of an approved template. */
  templateName?: string | null;
  language?: string | null;
  /** Optional reason; the backend ignores it if it doesn't store it yet. */
  reason?: MessageReason;
  /** Optional manual recipient selection; ignored when the backend doesn't support it. */
  customerIds?: string[];
  segment: MessageSegment;
  message: string;
  scheduledAt?: string | null;
};

export type WhatsappTemplate = {
  name: string;
  language: string;
  status: string;
  category: string | null;
  body: string;
  variables: string[];
  usable: boolean;
};

/** A flow: when it fires and the steps it runs: messages and POSTs to other tools. */
export type Automation = {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  offsetMin: number;
  actions: AutomationAction[];
  /** Signs every delivery (X-Nyspero-Signature). */
  secret: string;
  active: boolean;
  createdAt: string;
  lastDelivery: Pick<
    AutomationDelivery,
    "status" | "responseStatus" | "error" | "createdAt"
  > | null;
};

/** How one step answered a test run. */
export type AutomationStepResult = {
  actionId: string;
  event: string;
  ok: boolean;
  status: number | null;
  error: string | null;
  durationMs: number;
  /** Start of the receiver's answer. */
  response: string | null;
  /** The data that was sent. */
  payload: Record<string, unknown>;
};
