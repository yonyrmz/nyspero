import {
  addDays,
  appointmentEvent,
  bookingDetailsSchema,
  bookingSchema,
  formatPhone,
  icsFile,
  instantToZoned,
  isDateString,
  parseTime,
  paymentDueNow,
  slotsBetween,
  slotsForDate,
  todayIn,
  visibleSlots,
  zonedTimeToInstant,
} from "@nyspero/core";
import { and, asc, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import {
  type Appointment,
  appointments,
  type BookingLink,
  BUSY_STATUSES,
  type Business,
  bookingLinks,
  businesses,
  locationServices,
  locations,
  type OnlinePayment,
  onlinePayments,
  resourceLocations,
  resourcePhotos,
  resourceServices,
  resources,
  services,
} from "../db/schema.ts";
import { bearerToken, findApiKey } from "../lib/api-keys.ts";
import { clientIp, networkKey } from "../lib/client-ip.ts";
import { newBookingCode } from "../lib/codes.ts";
import { matchCustomer, saveBookingCustomer } from "../lib/customers.ts";
import { discountFor, usableGiftCard } from "../lib/gift-cards.ts";
import { businessCountry } from "../lib/holidays.ts";
import { type AppEnv, apiError, type Deps, parseBody, validateWith } from "../lib/http.ts";
import { findImage, imageUrls, photoUrls } from "../lib/images.ts";
import { listLocations, resolveLocation } from "../lib/locations.ts";
import { createRateLimiter } from "../lib/rate-limit.ts";
import { logForBusiness, withBusiness } from "../lib/rls.ts";
import { bookingRules, loadSchedules, pickLeastBusy } from "../lib/schedules.ts";

/** Longest range the booking calendar can ask for at once. */
const MAX_AVAILABILITY_DAYS = 62;
/** Upcoming bookings one customer can hold at the same business. */
const MAX_ACTIVE_BOOKINGS_PER_CUSTOMER = 3;
const HOUR = 60 * 60_000;

const giftCheckSchema = z.object({ code: z.string().min(1).max(40), serviceId: z.string().min(1) });

/** Endpoints used by the public booking page. No login required. */
export function publicRoutes({
  db,
  config,
  guard,
  automations,
  payments,
  notifications,
  calendar,
  subscriptions,
}: Deps) {
  const network = (c: Context) => networkKey(clientIp(c, config.trustProxy));
  // Límite por comercio, además del límite por red y contacto del booking guard.
  const bookingsPerTenant = createRateLimiter({ max: 200, windowMs: HOUR });

  /**
   * The business's access key when an AI agent calls (see routes/mcp.ts): it is trusted
   * like the business itself, so it skips the anti-bot puzzle and network limits.
   */
  const agentKey = async (c: Context, business: Business) => {
    const token = bearerToken(c);
    if (!token) return null;
    const key = await findApiKey(db, token);
    if (!key || key.businessId !== business.id) throw apiError(401, "invalid_key");
    return key;
  };

  /**
   * On a tenant host the business is already fixed by Host; a different :slug is a 404.
   * On the apex the /{slug} routes keep working as before.
   */
  const findBusiness = async (c: Context<AppEnv>, slug: string): Promise<Business> => {
    const hostBusiness = c.get("hostBusiness");
    if (hostBusiness) {
      if (hostBusiness.slug !== slug.toLowerCase()) throw apiError(404, "business_not_found");
      return hostBusiness;
    }
    const [business] = await db
      .select()
      .from(businesses)
      .where(eq(businesses.slug, slug.toLowerCase()));
    if (!business) throw apiError(404, "business_not_found");
    return business;
  };

  /** One of the business's booking links by its slug, if it's on; null for the main page. */
  const findLink = async (business: Business, slug: string | undefined) => {
    if (!slug) return null;
    const [link] = await db
      .select()
      .from(bookingLinks)
      .where(
        and(
          eq(bookingLinks.businessId, business.id),
          eq(bookingLinks.slug, slug.toLowerCase()),
          eq(bookingLinks.active, true),
        ),
      );
    if (!link) throw apiError(404, "link_not_found");
    return link;
  };

  /**
   * Whether a service can be booked here: a link offers its own services; the main page the
   * ones listed on it. An AI agent with the business's key books any active service.
   */
  const offered = (
    service: { id: string; listed: boolean },
    link: BookingLink | null,
    agent: boolean,
  ) => agent || (link ? link.serviceIds.includes(service.id) : service.listed);

  /**
   * Active locations with the services each can actually take bookings for and who works
   * there, and the services and professionals across them. A location without
   * professionals takes bookings on its own hours for every service it offers. Through a
   * booking link, only the services it offers.
   */
  const loadCatalog = async (business: Business, link: BookingLink | null = null) => {
    const places = (await listLocations(db, business.id)).filter((place) => place.active);
    const team = await db
      .select({ id: resources.id, name: resources.name })
      .from(resources)
      .where(and(eq(resources.businessId, business.id), eq(resources.active, true)))
      .orderBy(asc(resources.position), asc(resources.name));
    const teamIds = new Set(team.map((member) => member.id));
    const placeIds = places.map((place) => place.id);
    const [links, staffed, offered] = await Promise.all([
      team.length > 0
        ? db
            .select()
            .from(resourceServices)
            .where(inArray(resourceServices.resourceId, [...teamIds]))
        : [],
      placeIds.length > 0
        ? db.select().from(resourceLocations).where(inArray(resourceLocations.locationId, placeIds))
        : [],
      placeIds.length > 0
        ? db.select().from(locationServices).where(inArray(locationServices.locationId, placeIds))
        : [],
    ]);
    const catalog = await db
      .select({
        id: services.id,
        name: services.name,
        description: services.description,
        category: services.category,
        durationMin: services.durationMin,
        priceAmount: services.priceAmount,
        paymentMode: services.paymentMode,
        depositAmount: services.depositAmount,
        mode: services.mode,
        listed: services.listed,
      })
      .from(services)
      .where(and(eq(services.businessId, business.id), eq(services.active, true)))
      .orderBy(asc(services.position), asc(services.name))
      .then((rows) =>
        link
          ? // The link's own order.
            link.serviceIds.flatMap((id) => rows.filter((row) => row.id === id))
          : rows.filter((row) => row.listed),
      );
    // Payment settings only mean something while the business can be paid here.
    const accepting = await payments.accepting(business.id);

    // An online service needs someone whose calendar can make the call.
    const online = new Set(catalog.filter((service) => service.mode === "online").map((s) => s.id));
    const hosts =
      online.size > 0 ? await calendar.meetingHosts(business.id) : new Set<string | null>();
    const hosting = (resourceId: string | null, serviceId: string) =>
      !online.has(serviceId) || hosts.has(resourceId);
    const doing = (resourceId: string, serviceId: string) =>
      links.some((link) => link.resourceId === resourceId && link.serviceId === serviceId) &&
      hosting(resourceId, serviceId);
    const bookableLocations = places
      .map((place) => {
        const here = staffed
          .filter((link) => link.locationId === place.id && teamIds.has(link.resourceId))
          .map((link) => link.resourceId);
        const serviceIds = catalog
          .filter(
            (service) =>
              offered.some(
                (link) => link.locationId === place.id && link.serviceId === service.id,
              ) &&
              (here.length === 0
                ? hosting(null, service.id)
                : here.some((resourceId) => doing(resourceId, service.id))),
          )
          .map((service) => service.id);
        return {
          id: place.id,
          name: place.name,
          address: place.address,
          phone: place.phone,
          serviceIds,
          professionalIds: here.filter((resourceId) =>
            serviceIds.some((serviceId) => doing(resourceId, serviceId)),
          ),
        };
      })
      // A location with nothing bookable would lead customers to an empty list.
      .filter((place) => place.serviceIds.length > 0);

    const bookable = new Set(bookableLocations.flatMap((place) => place.serviceIds));
    const working = new Set(bookableLocations.flatMap((place) => place.professionalIds));
    const photos = await photoUrls(db, business.slug, [...working]);
    return {
      locations: bookableLocations,
      services: catalog
        .filter((service) => bookable.has(service.id))
        .map((service) => (accepting ? service : { ...service, paymentMode: "none" as const })),
      professionals: team
        .filter((member) => working.has(member.id))
        .map((member) => ({
          ...member,
          photoUrl: photos.get(member.id) ?? null,
          serviceIds: links
            .filter((link) => link.resourceId === member.id && bookable.has(link.serviceId))
            .map((link) => link.serviceId),
        })),
    };
  };

  const findActiveService = async (business: Business, serviceId: string) => {
    const [service] = await db
      .select()
      .from(services)
      .where(
        and(
          eq(services.businessId, business.id),
          eq(services.id, serviceId),
          eq(services.active, true),
        ),
      );
    if (!service) throw apiError(404, "service_not_found");
    return service;
  };

  /** A booking as the customer sees it. */
  const bookedView = (
    appointment: Appointment,
    business: Business,
    location: { name: string | null; address: string | null },
  ) => {
    const { date, time } = instantToZoned(appointment.startsAt.getTime(), business.timezone);
    return {
      id: appointment.id,
      code: appointment.code,
      status: appointment.status,
      date,
      time,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      serviceName: appointment.serviceName,
      resourceName: appointment.resourceName,
      priceAmount: appointment.priceAmount,
      discountAmount: appointment.discountAmount,
      currency: business.currency,
      location,
      mode: appointment.mode,
      meetingUrl: appointment.meetingUrl,
    };
  };

  /** A payment as the customer waiting for it sees it. */
  const paymentState = async (business: Business, payment: OnlinePayment) => {
    const [booked] = payment.appointmentId
      ? await db
          .select({
            appointment: appointments,
            location: { name: locations.name, address: locations.address },
          })
          .from(appointments)
          .leftJoin(locations, eq(locations.id, appointments.locationId))
          .where(eq(appointments.id, payment.appointmentId))
      : [];
    return {
      payment: {
        id: payment.id,
        status: payment.status,
        amount: payment.amount,
        currency: payment.currency,
        expiresAt: payment.expiresAt,
        checkoutUrl: payment.status === "pending" ? payment.checkoutUrl : null,
        qrData: payment.qrData ?? null,
      },
      appointment: booked
        ? bookedView(booked.appointment, business, {
            name: booked.location?.name ?? null,
            address: booked.location?.address ?? null,
          })
        : null,
    };
  };

  return (
    new Hono<AppEnv>()
      .get("/businesses/:slug", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        const link = await findLink(business, c.req.query("link"));
        return c.json({
          link: link ? { slug: link.slug, name: link.name, description: link.description } : null,
          business: {
            name: business.name,
            slug: business.slug,
            description: business.description,
            timezone: business.timezone,
            currency: business.currency,
            locale: business.locale,
            phone: business.phone,
            email: business.email,
            address: business.address,
            maxAdvanceDays: business.maxAdvanceDays,
            country: businessCountry(business),
            bookingForm: business.bookingForm,
            brandColor: business.brandColor,
            pageTheme: business.pageTheme,
            ...(await imageUrls(db, business.id, business.slug)),
          },
          ...(await loadCatalog(business, link)),
        });
      })

      .get("/businesses/:slug/images/:kind", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        const kind = c.req.param("kind");
        if (kind !== "logo" && kind !== "cover") throw apiError(404, "not_found");
        const image = await findImage(db, business.id, kind);
        if (!image) throw apiError(404, "not_found");
        // URLs carry the upload time (?v=…), so a new upload gets a new URL.
        return c.body(new Uint8Array(image.data), 200, {
          "Content-Type": image.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        });
      })

      .get("/businesses/:slug/professionals/:resourceId/photo", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        const [photo] = await db
          .select({ contentType: resourcePhotos.contentType, data: resourcePhotos.data })
          .from(resourcePhotos)
          .innerJoin(resources, eq(resources.id, resourcePhotos.resourceId))
          .where(
            and(
              eq(resources.businessId, business.id),
              eq(resourcePhotos.resourceId, c.req.param("resourceId")),
            ),
          );
        if (!photo) throw apiError(404, "not_found");
        // URLs carry the upload time (?v=…), so a new upload gets a new URL.
        return c.body(new Uint8Array(photo.data), 200, {
          "Content-Type": photo.contentType,
          "Cache-Control": "public, max-age=31536000, immutable",
        });
      })

      /**
       * Free start times per date, { days: { "2026-10-24": ["09:00", "09:30"] } }, and who
       * is free at each one, { staff: { "2026-10-24": { "09:00": [id, …] } } }, so the
       * customer can pick a time first and then a person.
       */
      /**
       * A puzzle to solve before booking, harder while the business gets an unusual
       * number of bookings (see lib/booking-guard.ts).
       */
      /**
       * Whether a discount code works for a service, and how much it takes off. Limited like
       * the availability lookups, so codes can't be guessed by trying many.
       */
      .post("/businesses/:slug/gift-code", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        if (!(await agentKey(c, business)) && !guard.allow.availability(network(c))) {
          throw apiError(429, "too_many_requests");
        }
        const input = await parseBody(c, giftCheckSchema);
        const service = await findActiveService(business, input.serviceId);
        const card = await usableGiftCard(db, business, { code: input.code }, "discount");
        const price = service.priceAmount ?? 0;
        return c.json({
          code: card.code,
          percent: card.percent,
          amount: card.amount,
          priceAmount: price,
          discountAmount: discountFor(card, price),
        });
      })

      .get("/businesses/:slug/challenge", async (c) => {
        if (!guard.allow.challenge(network(c))) throw apiError(429, "too_many_requests");
        const business = await findBusiness(c, c.req.param("slug"));
        const surge = await guard.surge(business.id);
        const level = surge.active ? "protected" : "normal";
        return c.json({ challenge: await guard.challenge(business.id, level), level });
      })

      .get("/businesses/:slug/availability", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        const agent = Boolean(await agentKey(c, business));
        if (!agent && !guard.allow.availability(network(c))) {
          throw apiError(429, "too_many_requests");
        }
        const { serviceId = "", resourceId, locationId, from = "", to = "", link } = c.req.query();
        if (!isDateString(from) || !isDateString(to) || to < from) {
          throw apiError(400, "invalid_range");
        }
        if (to > addDays(from, MAX_AVAILABILITY_DAYS)) throw apiError(400, "invalid_range");
        const location = await resolveLocation(db, business.id, locationId, { forBooking: true });
        const service = await findActiveService(business, serviceId);
        if (!offered(service, await findLink(business, link), agent)) {
          throw apiError(404, "service_not_found");
        }
        const schedules = await loadSchedules(
          db,
          business,
          location.id,
          service.id,
          resourceId || null,
          from,
          to,
          undefined,
          service.mode === "online" ? await calendar.meetingHosts(business.id) : undefined,
        );
        const slots = slotsBetween(
          from,
          to,
          service,
          schedules,
          bookingRules(business),
          Date.now(),
        );
        const days: Record<string, string[]> = {};
        const staff: Record<string, Record<string, string[]>> = {};
        for (const [date, all] of Object.entries(slots)) {
          // Some free times stay hidden when the business wants to look busier.
          const list = visibleSlots(all, date, business.hiddenSlotsPercent, business.id);
          days[date] = list.map((slot) => slot.time);
          staff[date] = Object.fromEntries(
            list.map((slot) => [
              slot.time,
              slot.resourceIds.filter((id): id is string => id !== null),
            ]),
          );
        }
        return c.json({ days, staff, today: todayIn(business.timezone) });
      })

      .post("/businesses/:slug/bookings", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        if (!bookingsPerTenant(business.id)) {
          logForBusiness("warn", "booking_rate_limited", business.id);
          throw apiError(429, "too_many_requests");
        }
        await subscriptions.requireActiveSubscription(business.id);
        await subscriptions.checkLimit(business.id, "turnos");
        const input = await parseBody(c, bookingSchema);
        const { customer: details, answers } = validateWith(
          bookingDetailsSchema(business.bookingForm, businessCountry(business)),
          { customer: input.customer, answers: input.answers },
        );
        const key = await agentKey(c, business);
        if (!key) {
          // The puzzle first: limits are only counted for requests that did the work, so
          // nobody can use up the quota of a network shared with real customers for free.
          const surge = await guard.surge(business.id);
          const problem = await guard.spendProof(
            input.proof,
            business.id,
            surge.active ? "protected" : "normal",
          );
          if (problem) throw apiError(403, "challenge_failed", { proof: problem });
          if (guard.capped(surge)) throw apiError(429, "busy");
          if (!guard.allow.booking(business.id, network(c), surge)) {
            throw apiError(429, "too_many_requests");
          }
        }
        for (const contact of [details.phone, details.email]) {
          if (contact && !guard.allow.contact(business.id, contact)) {
            throw apiError(429, "too_many_requests");
          }
        }
        const location = await resolveLocation(db, business.id, input.locationId, {
          forBooking: true,
        });
        const service = await findActiveService(business, input.serviceId);
        const link = await findLink(business, input.link);
        if (!offered(service, link, Boolean(key))) throw apiError(404, "service_not_found");
        const now = Date.now();
        const startsAt = zonedTimeToInstant(input.date, parseTime(input.time), business.timezone);
        const endsAt = startsAt + service.durationMin * 60_000;
        const hosts =
          service.mode === "online" ? await calendar.meetingHosts(business.id) : undefined;
        // An AI agent books for the customer and has no way to send them to pay.
        const connection = await payments.findConnection(business.id);
        const takesPayment = !key && service.paymentMode !== "none" && connection !== null;
        const mode = connection?.qrEnabled ? "qr" : "checkout";

        const dropped: OnlinePayment[] = [];
        let resumedBooking = false;
        const { appointment, held, resumed } = await withBusiness(db, business.id, async (tx) => {
          // One booking at a time per business: the next one waits here and then sees
          // this appointment when it re-checks the slot, so a time can't be taken twice.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${business.id}, 0))`);

          const match = await matchCustomer(tx, business.id, details);
          if (match.customer && !key) {
            // Coming back to a payment left open: the same booking picks it up again, and
            // anything else replaces it, so nobody is kept out by their own unpaid time.
            for (const open of await payments.heldBy(tx, match.customer.id)) {
              const same =
                open.appointment.serviceId === service.id &&
                open.appointment.locationId === location.id &&
                open.appointment.startsAt.getTime() === startsAt &&
                (input.resourceId === null || open.appointment.resourceId === input.resourceId);
              const owes = paymentDueNow(service, service.priceAmount ?? 0, input.payNow);
              if (
                same &&
                takesPayment &&
                !input.giftCode &&
                (open.payment.checkoutUrl || open.payment.qrData) &&
                open.payment.amount === owes &&
                open.payment.expiresAt.getTime() > now
              ) {
                resumedBooking = true;
                return { appointment: open.appointment, held: open.payment, resumed: true };
              }
              const closed = await payments.replace(tx, open.payment);
              if (closed) dropped.push(closed);
            }
          }
          if (match.customer) {
            const theirs = and(
              eq(appointments.customerId, match.customer.id),
              inArray(appointments.status, BUSY_STATUSES),
            );
            // The same person can't be in two places: say which booking they already have.
            const [clash] = await tx
              .select({ code: appointments.code, startsAt: appointments.startsAt })
              .from(appointments)
              .where(
                and(
                  theirs,
                  lt(appointments.startsAt, new Date(endsAt)),
                  gt(appointments.endsAt, new Date(startsAt)),
                ),
              )
              .limit(1);
            if (clash) {
              throw apiError(409, "already_booked", {
                code: clash.code,
                startsAt: clash.startsAt.toISOString(),
              });
            }
            const [upcoming] = await tx
              .select({ total: count() })
              .from(appointments)
              .where(and(theirs, gt(appointments.startsAt, new Date(now))));
            if ((upcoming?.total ?? 0) >= MAX_ACTIVE_BOOKINGS_PER_CUSTOMER) {
              throw apiError(409, "too_many_bookings");
            }
          }

          const schedules = await loadSchedules(
            tx,
            business,
            location.id,
            service.id,
            input.resourceId,
            input.date,
            input.date,
            undefined,
            hosts,
          );
          // A time hidden to look busier can't be booked either.
          const slot = visibleSlots(
            slotsForDate(input.date, service, schedules, bookingRules(business), now),
            input.date,
            business.hiddenSlotsPercent,
            business.id,
          ).find((candidate) => candidate.time === input.time);
          if (!slot) throw apiError(409, "slot_taken");

          const resourceId = pickLeastBusy(slot.resourceIds, schedules, slot.start);
          const [resource] = resourceId
            ? await tx
                .select({ name: resources.name })
                .from(resources)
                .where(eq(resources.id, resourceId))
            : [];

          // Checked in the booking queue, so a code's last use goes to one booking only.
          const gift = input.giftCode?.trim()
            ? await usableGiftCard(tx, business, { code: input.giftCode }, "discount")
            : null;

          const customerId = await saveBookingCustomer(tx, business.id, match, details);

          const price = service.priceAmount ?? 0;
          const discountAmount = gift ? discountFor(gift, price) : 0;
          const due = takesPayment
            ? paymentDueNow(service, price - discountAmount, input.payNow)
            : 0;

          // Dentro de la transacción de reserva: ni un turno de más ni un contador desparejo.
          if (!resumedBooking) await subscriptions.checkLimit(business.id, "turnos", tx);
          const [created] = await tx
            .insert(appointments)
            .values({
              code: await newBookingCode(tx),
              businessId: business.id,
              locationId: location.id,
              serviceId: service.id,
              resourceId,
              customerId,
              startsAt: new Date(slot.start),
              endsAt: new Date(slot.end),
              serviceName: service.name,
              resourceName: resource?.name ?? null,
              priceAmount: service.priceAmount,
              discountAmount,
              giftCardId: gift?.id ?? null,
              answers,
              source: key ? "agent" : "online",
              sourceLabel: key?.name ?? null,
              mode: service.mode,
              bufferBeforeMin: service.bufferBeforeMin,
              bufferAfterMin: service.bufferAfterMin,
              bookingLinkId: link?.id ?? null,
              bookingLinkName: link?.name ?? null,
              status: due > 0 ? "pending_payment" : "confirmed",
            })
            .returning();
          if (!created) throw apiError(500, "internal_error");
          if (!resumedBooking) await subscriptions.incrementTurnos(tx, business.id);
          const payment =
            due > 0
              ? await payments.hold(tx, {
                  business,
                  appointmentId: created.id,
                  amount: due,
                  now,
                  mode,
                })
              : null;
          return { appointment: created, held: payment, resumed: false };
        });
        await payments.cancelOrders(dropped);
        if (!key) guard.noteBooking(business.id);
        const view = bookedView(appointment, business, {
          name: location.name,
          address: location.address,
        });
        if (held) {
          // Confirmed, and announced, only once it's paid.
          const payment =
            resumed || mode === "qr"
              ? held
              : await payments.checkout(
                  held,
                  business,
                  appointment.serviceName,
                  c.get("requestOrigin"),
                );
          return c.json(
            {
              appointment: view,
              payment: {
                id: payment.id,
                checkoutUrl: payment.checkoutUrl,
                qrData: payment.qrData ?? null,
                amount: payment.amount,
              },
            },
            resumed ? 200 : 201,
          );
        }
        // First, so the call's link is in the confirmation and on the page.
        view.meetingUrl = (await calendar.appointmentChanged(appointment.id)).meetingUrl;
        await automations.emit(appointment.id, "created", undefined, c.get("requestOrigin"));
        await notifications.appointmentBooked(appointment.id, null);
        return c.json({ appointment: view, payment: null }, 201);
      })

      /** How a payment stands, for the page the customer comes back to from paying. */
      // The booking as an event for the customer's calendar: what Apple's calendar and
      // others open ready to save. The booking code is what the customer holds; the event
      // carries the service, the time and the place, never who booked it.
      .get("/businesses/:slug/appointments/:code/calendar.ics", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        const code = c.req.param("code").trim().toUpperCase();
        const [found] = await db
          .select({
            appointment: appointments,
            location: { name: locations.name, address: locations.address },
          })
          .from(appointments)
          .leftJoin(locations, eq(locations.id, appointments.locationId))
          .where(and(eq(appointments.businessId, business.id), eq(appointments.code, code)));
        if (found?.appointment.status !== "confirmed") {
          throw apiError(404, "appointment_not_found");
        }
        const { appointment, location } = found;
        const event = appointmentEvent({
          id: appointment.id,
          code: appointment.code,
          businessName: business.name,
          businessPhone: business.phone ? formatPhone(business.phone) : null,
          serviceName: appointment.serviceName,
          resourceName: appointment.resourceName,
          location: {
            name: location?.name ?? null,
            address: location?.address ?? business.address,
          },
          meetingUrl: appointment.meetingUrl,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
          language: business.locale,
        });
        return c.body(icsFile(event), 200, {
          "Content-Type": "text/calendar; charset=utf-8",
          // Opened right away where the device can (Safari shows "Add to Calendar").
          "Content-Disposition": `inline; filename="${appointment.code}.ics"`,
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex",
        });
      })

      .get("/businesses/:slug/payments/:paymentId", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        if (!guard.allow.availability(network(c))) throw apiError(429, "too_many_requests");
        const [found] = await db
          .select()
          .from(onlinePayments)
          .where(
            and(
              eq(onlinePayments.businessId, business.id),
              eq(onlinePayments.id, c.req.param("paymentId")),
            ),
          );
        if (!found) throw apiError(404, "payment_not_found");
        return c.json(await paymentState(business, await payments.refresh(found)));
      })

      /** The customer doesn't want to pay after all: the time goes back straight away. */
      .post("/businesses/:slug/payments/:paymentId/cancel", async (c) => {
        const business = await findBusiness(c, c.req.param("slug"));
        if (!guard.allow.availability(network(c))) throw apiError(429, "too_many_requests");
        const [found] = await db
          .select()
          .from(onlinePayments)
          .where(
            and(
              eq(onlinePayments.businessId, business.id),
              eq(onlinePayments.id, c.req.param("paymentId")),
            ),
          );
        if (!found) throw apiError(404, "payment_not_found");
        return c.json(await paymentState(business, await payments.abandon(found)));
      })
  );
}
