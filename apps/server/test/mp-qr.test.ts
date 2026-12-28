import { addDays, todayIn, weekdayOf } from "@nyspero/core";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onlinePayments, paymentConnections } from "../src/db/schema.ts";
import { createBusiness, createTestApp, setUpOwner } from "./helpers.ts";

/**
 * Regresión del flujo QR dinámico de Mercado Pago (CONTRATO-F7-QR) sin red real:
 * globalThis.fetch se reemplaza por un doble que emula Orders API, sucursales y POS.
 */
const MP_URL = "https://mp-qr.test";
const TOKEN = "APP_USR-qr-test-token-long-enough";
const QR_DATA = "00020101021226730014ar.com.mercadopagoQR-DINAMICO-DE-TEST520458125303032540550.00";
const USER_ID = 987;

type Call = {
  method: string;
  path: string;
  headers: Headers;
  body: Record<string, unknown> | null;
};

type FakeOrder = {
  id: string;
  status: string;
  status_detail?: string;
  external_reference?: string;
  checkout_url?: string;
  type_response?: { qr_data: string };
};

type Pos = { id: string; store_id: string; external_id: string };

/** Doble de fetch: cualquier URL fuera de MP falla en vez de tocar la red. */
function fakeMercadopago() {
  const calls: Call[] = [];
  const orders = new Map<string, FakeOrder>();
  const stores = new Map<string, { id: string; user_id: number }>();
  const storeKeys = new Map<string, string>();
  const pos = new Map<string, Pos>();
  const state = { failOrders: false, failStores: false, failPos: false, failCancels: false };

  const json = (status: number, value: unknown) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });

  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const request = typeof input !== "string" && !(input instanceof URL) ? input : null;
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers ?? request?.headers);
      if (!url.startsWith(`${MP_URL}/`)) {
        throw new Error(`unexpected network call: ${method} ${url}`);
      }
      const path = url.slice(MP_URL.length);
      const raw = typeof init?.body === "string" ? init.body : "";
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      calls.push({ method, path, headers, body });

      if (path === "/users/me" && method === "GET") {
        return json(200, {
          id: USER_ID,
          nickname: "BARBER",
          first_name: "Barber",
          last_name: "Shop",
          site_id: "MLA",
          tags: [],
        });
      }

      const userStores = /^\/users\/(\d+)\/stores$/.exec(path);
      if (userStores) {
        if (method === "GET") return json(200, { results: [...stores.values()] });
        if (method === "POST") {
          if (state.failStores) return json(500, {});
          const key = headers.get("x-idempotency-key");
          if (key && storeKeys.has(key)) return json(200, { id: storeKeys.get(key) });
          const id = `STORE-${stores.size + 1}`;
          stores.set(id, { id, user_id: Number(userStores[1]) });
          if (key) storeKeys.set(key, id);
          return json(201, { id });
        }
      }

      if (path === "/v2/pos") {
        if (method === "GET") return json(200, { elements: [...pos.values()] });
        if (method === "POST") {
          if (state.failPos) return json(500, {});
          const externalId = String(body?.external_id ?? "");
          const existing = pos.get(externalId);
          if (existing) return json(200, existing);
          const created: Pos = {
            id: `POS-${pos.size + 1}`,
            store_id: String(body?.store_id ?? ""),
            external_id: externalId,
          };
          pos.set(externalId, created);
          return json(201, created);
        }
      }

      if (path === "/v1/orders" && method === "POST") {
        if (state.failOrders) return json(500, {});
        const id = `ORD${orders.size + 1}`;
        const order: FakeOrder = {
          id,
          status: "created",
          external_reference: body?.external_reference
            ? String(body.external_reference)
            : undefined,
        };
        if (body?.type === "qr") order.type_response = { qr_data: QR_DATA };
        else order.checkout_url = `https://checkout.test/${id}`;
        orders.set(id, order);
        return json(201, order);
      }

      const orderMatch = /^\/v1\/orders\/([^/]+)(\/cancel|\/refund)?$/.exec(path);
      if (orderMatch) {
        const order = orders.get(orderMatch[1] ?? "");
        if (!order) return json(404, {});
        if (method === "GET") return json(200, order);
        if (method === "POST" && orderMatch[2] === "/cancel") {
          if (state.failCancels) return json(409, {});
          order.status = "canceled";
          return json(200, order);
        }
        if (method === "POST" && orderMatch[2] === "/refund") {
          order.status = "refunded";
          return json(200, order);
        }
      }

      return json(404, { message: `unhandled ${method} ${path}` });
    },
  );

  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    orders,
    stores,
    pos,
    state,
    posts: (path: string) => calls.filter((call) => call.method === "POST" && call.path === path),
    orderIdFor: (externalReference: string) =>
      [...orders.values()].find((order) => order.external_reference === externalReference)?.id,
  };
}

function nextSaturday(): string {
  let date = addDays(todayIn("America/Argentina/Buenos_Aires"), 2);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
}

async function shop(qr = true) {
  const mercadopago = fakeMercadopago();
  const app = await createTestApp({ mercadopagoApiUrl: MP_URL });
  const owner = await setUpOwner(app);
  const business = await createBusiness(owner, {
    currency: "ARS",
    timezone: "America/Argentina/Buenos_Aires",
  });
  const base = `/api/businesses/${business.id}`;
  const connect = () => owner.put(`${base}/payments`, { accessToken: TOKEN, qrEnabled: qr });
  const connected = await connect();
  if (connected.status !== 200) {
    throw new Error(`connect failed: ${JSON.stringify(connected.body)}`);
  }
  const created = await owner.post(`${base}/services`, {
    name: "Corte",
    durationMin: 60,
    priceAmount: 5_000,
    paymentMode: "full",
  });
  const customer = app.client();
  const date = nextSaturday();
  const book = (extra: Record<string, unknown> = {}, time = "10:00") =>
    customer.post(`/api/public/businesses/${business.slug}/bookings`, {
      serviceId: created.body.service.id,
      resourceId: null,
      date,
      time,
      customer: { firstName: "Ana", lastName: "Pérez", phone: "+54 9 11 5555 1234" },
      ...extra,
    });
  const look = (id: string) =>
    customer.get(`/api/public/businesses/${business.slug}/payments/${id}`);
  const cancel = (id: string) =>
    customer.post(`/api/public/businesses/${business.slug}/payments/${id}/cancel`);
  const free = async () => {
    const { body } = await customer.get(
      `/api/public/businesses/${business.slug}/availability?serviceId=${created.body.service.id}&from=${date}&to=${date}`,
    );
    return body.days[date] as string[];
  };
  const webhook = (orderId: string) =>
    app.client().post("/api/public/payments/mercadopago", { data: { id: orderId } });
  return {
    app,
    owner,
    base,
    business,
    connect,
    book,
    look,
    cancel,
    free,
    webhook,
    mercadopago,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("seña con QR dinámico de Mercado Pago", () => {
  it("crea la orden QR con el payload exacto, los dos decimales y los headers", async () => {
    const { business, book, mercadopago } = await shop();
    const { status, body } = await book();
    expect(status).toBe(201);
    expect(body.appointment.status).toBe("pending_payment");
    expect(body.payment.amount).toBe(5_000);

    const qrCalls = mercadopago.posts("/v1/orders").filter((call) => call.body?.type === "qr");
    expect(qrCalls).toHaveLength(1);
    const qrCall = qrCalls[0] as Call;
    const payload = qrCall.body as Record<string, unknown>;

    expect(qrCall.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(qrCall.headers.get("x-idempotency-key")).toBe(body.payment.id);
    expect(payload).toMatchObject({
      type: "qr",
      total_amount: "50.00",
      external_reference: body.payment.id,
      expiration_time: "PT15M",
      config: {
        qr: {
          external_pos_id: `nyspero${business.id.replaceAll("-", "")}`,
          mode: "dynamic",
        },
      },
      transactions: {
        payments: [{ amount: "50.00" }],
      },
    });
    const amount = payload.total_amount as string;
    expect(amount).toMatch(/^\d+\.\d{2}$/);
    const payments = (payload.transactions as { payments: { amount: string }[] }).payments;
    expect(payments[0]?.amount).toBe(amount);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it("extrae type_response.qr_data, lo persiste en online_payments y lo expone al cliente", async () => {
    const { app, book, look } = await shop();
    const { body } = await book();
    expect(body.payment.qrData).toBe(QR_DATA);

    const [stored] = await app.db
      .select()
      .from(onlinePayments)
      .where(eq(onlinePayments.id, body.payment.id));
    expect(stored?.qrData).toBe(QR_DATA);

    const { status, body: state } = await look(body.payment.id);
    expect(status).toBe(200);
    expect(state.payment.status).toBe("pending");
    expect(state.payment.qrData).toBe(QR_DATA);
    expect(state.appointment.status).toBe("pending_payment");
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  it("crea sucursal y caja una sola vez, con external_id determinista", async () => {
    const { app, business, connect, book, mercadopago } = await shop();
    await connect();
    const first = await book();
    const second = await book(
      { customer: { firstName: "Luz", lastName: "Gómez", phone: "+54 9 11 5555 4321" } },
      "11:00",
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const storePosts = mercadopago.posts(`/users/${USER_ID}/stores`);
    const posPosts = mercadopago.posts("/v2/pos");
    expect(storePosts).toHaveLength(1);
    expect(storePosts[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(storePosts[0]?.headers.get("x-idempotency-key")).toBe(`nyspero-store-${business.id}`);
    expect(posPosts).toHaveLength(1);
    expect(posPosts[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(posPosts[0]?.body).toMatchObject({
      store_id: storePosts[0] ? expect.any(String) : "",
      external_id: `nyspero${business.id.replaceAll("-", "")}`,
    });
    expect(mercadopago.pos.size).toBe(1);

    const [connection] = await app.db
      .select()
      .from(paymentConnections)
      .where(eq(paymentConnections.businessId, business.id));
    expect(connection?.externalPosId).toBe(`nyspero${business.id.replaceAll("-", "")}`);
    expect(connection?.qrEnabled).toBe(true);

    const orderKeys = mercadopago
      .posts("/v1/orders")
      .map((call) => call.headers.get("x-idempotency-key"));
    expect(orderKeys).toHaveLength(2);
    expect(new Set(orderKeys).size).toBe(2);
  });

  it("cancela la orden QR, libera el turno y reembolsa un pago tardío", async () => {
    const { book, cancel, free, webhook, mercadopago, look } = await shop();
    const { body } = await book();
    const orderId = mercadopago.orderIdFor(body.payment.id);
    expect(orderId).toBeTruthy();
    expect(await free()).not.toContain("10:00");

    const cancelled = await cancel(body.payment.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.payment.status).toBe("abandoned");
    expect(cancelled.body.appointment.status).toBe("cancelled");
    expect(cancelled.body.payment.qrData).toBe(QR_DATA);
    expect(mercadopago.orders.get(orderId ?? "")?.status).toBe("canceled");
    expect(await free()).toContain("10:00");

    const cancelCalls = mercadopago.posts(`/v1/orders/${orderId}/cancel`);
    expect(cancelCalls).toHaveLength(1);
    expect(cancelCalls[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(cancelCalls[0]?.headers.get("x-idempotency-key")).toBe(`cancel-${orderId}`);

    // El cliente abandonó el turno: si el dinero llega igual, se devuelve.
    (mercadopago.orders.get(orderId ?? "") as FakeOrder).status = "processed";
    await webhook(orderId ?? "");
    expect((await look(body.payment.id)).body.payment.status).toBe("refunded");
    expect(mercadopago.orders.get(orderId ?? "")?.status).toBe("refunded");
  });

  it("confirma el turno por notified() / webhook Order (Mercado Pago) sin duplicar depósitos", async () => {
    const { book, look, webhook, mercadopago, owner, base } = await shop();
    const { body } = await book();
    const orderId = mercadopago.orderIdFor(body.payment.id);
    expect(orderId).toBeTruthy();
    expect(body.payment.qrData).toBe(QR_DATA);

    (mercadopago.orders.get(orderId ?? "") as FakeOrder).status = "processed";
    await webhook(orderId ?? "");
    await webhook(orderId ?? "");

    const state = await look(body.payment.id);
    expect(state.body.payment.status).toBe("paid");
    expect(state.body.payment.qrData).toBe(QR_DATA);
    expect(state.body.appointment.status).toBe("confirmed");
    const deposits = (await owner.get(`${base}/deposits`)).body.deposits;
    expect(deposits).toHaveLength(1);
    expect(deposits[0]).toMatchObject({ amount: 5_000, method: "online" });
  });

  it("mantiene Checkout Pro para negocios que no activan QR", async () => {
    const { book, mercadopago } = await shop(false);
    const { status, body } = await book();
    expect(status).toBe(201);
    expect(body.payment.checkoutUrl).toBe("https://checkout.test/ORD1");
    expect(body.payment.qrData ?? null).toBeNull();
    const orderCalls = mercadopago.posts("/v1/orders");
    expect(orderCalls).toHaveLength(1);
    expect(orderCalls[0]?.body).toMatchObject({ type: "online" });
    expect(mercadopago.pos.size).toBe(0);
  });
});
