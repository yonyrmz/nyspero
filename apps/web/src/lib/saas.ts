import { checkSlug } from "@nyspero/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "./api.ts";

/** A plan from GET /api/planes; prices are ARS in minor units, as stored in the DB. */
export type Plan = {
  id: string;
  codigo: string;
  nombre: string;
  precioMensualARS: number;
  maxProfesionales: number | null;
  maxTurnosMes: number | null;
  dominioPropio: boolean;
  whatsappCloud: boolean;
  googleCalendar: boolean;
  activo?: boolean;
};

export type SubscriptionState = "trial" | "activa" | "morosa" | "cancelada";

export type Subscription = {
  id?: string;
  businessId?: string;
  planId: string | null;
  estado: SubscriptionState;
  trialHasta: string | null;
  proximoCobro: string | null;
  paymentReference?: string | null;
};

export type Usage = {
  periodo: string;
  turnosCreados: number;
  avisosEnviados: number;
  maxTurnosMes: number | null;
  maxProfesionales: number | null;
};

/** Real Mercado Pago checkout returned by POST /api/businesses/:id/subscription/plan. */
export type PlanCheckout = {
  checkoutUrl: string;
  amount: number;
  currency: "ARS";
};

export type SubscriptionOverview = {
  plan: Plan | null;
  subscription: Subscription | null;
  usage: Usage | null;
  /** Days of trial left as reported by the server, when available. */
  trialDaysLeft: number | null;
  planes: Plan[];
};

/** One business as listed by GET /api/superadmin/businesses. */
export type SuperadminBusiness = {
  id: string;
  name: string;
  slug: string;
  activa: boolean;
  plan: Plan | null;
  subscription: Subscription | null;
  usage: Usage | null;
  domains: { hostname: string; estado: string }[];
  createdAt: string | null;
};

export type AuditEntry = {
  id: string;
  actorId: string | null;
  accion: string;
  targetBusinessId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string | null;
};

/** Normalizes the envelopes used by the F2 endpoints without inventing values. */
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function optionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function parsePlan(value: unknown): Plan | null {
  const row = object(value);
  const id = optionalString(row.id);
  const codigo = optionalString(row.codigo);
  const nombre = optionalString(row.nombre);
  if (!id || !codigo || !nombre) return null;
  const price = optionalNumber(row.precioMensualARS) ?? 0;
  return {
    id,
    codigo,
    nombre,
    precioMensualARS: price,
    maxProfesionales: optionalNumber(row.maxProfesionales),
    maxTurnosMes: optionalNumber(row.maxTurnosMes),
    dominioPropio: optionalBoolean(row.dominioPropio) ?? false,
    whatsappCloud: optionalBoolean(row.whatsappCloud) ?? false,
    googleCalendar: optionalBoolean(row.googleCalendar) ?? false,
    activo: optionalBoolean(row.activo) ?? undefined,
  };
}

export function normalizePlans(data: unknown): Plan[] {
  const root = object(data);
  const source = root.plans !== undefined ? root.plans : data;
  return list<unknown>(source)
    .map(parsePlan)
    .filter((plan): plan is Plan => plan !== null);
}

function parseSubscription(value: unknown): Subscription | null {
  const row = object(value);
  const estado = optionalString(row.estado);
  const trialHasta = optionalString(row.trialHasta);
  const proximoCobro = optionalString(row.proximoCobro);
  if (!estado && !trialHasta && !proximoCobro && !row.planId) return null;
  const validStates: SubscriptionState[] = ["trial", "activa", "morosa", "cancelada"];
  return {
    id: optionalString(row.id) ?? undefined,
    businessId: optionalString(row.businessId) ?? undefined,
    planId: optionalString(row.planId),
    estado: validStates.includes(estado as SubscriptionState)
      ? (estado as SubscriptionState)
      : "trial",
    trialHasta,
    proximoCobro,
    paymentReference: optionalString(row.paymentReference),
  };
}

function parseUsage(value: unknown): Usage | null {
  const row = object(value);
  const periodo = optionalString(row.periodo);
  const turnosCreados = optionalNumber(row.turnosCreados);
  const avisosEnviados = optionalNumber(row.avisosEnviados);
  if (!periodo && turnosCreados === null && avisosEnviados === null) return null;
  return {
    periodo: periodo ?? "",
    turnosCreados: turnosCreados ?? 0,
    avisosEnviados: avisosEnviados ?? 0,
    maxTurnosMes: optionalNumber(row.maxTurnosMes),
    maxProfesionales: optionalNumber(row.maxProfesionales),
  };
}

/** Accepts { plan, subscription, usage } and variants where they sit under one key. */
export function normalizeSubscriptionOverview(data: unknown): SubscriptionOverview {
  const root = object(data);
  const nested = object(root.subscription);
  const plan =
    parsePlan(root.plan ?? nested.plan) ??
    (root.planCodigo || root.planNombre
      ? parsePlan({ id: root.planId, codigo: root.planCodigo, nombre: root.planNombre })
      : null);
  const subscription = parseSubscription(
    root.subscription && (nested.estado || nested.trialHasta || nested.planId) ? nested : root,
  );
  const rawUsage = parseUsage(
    root.usage ?? root.uso ?? root.usageCounters ?? root.contador ?? root.counter,
  );
  const usage = rawUsage
    ? {
        ...rawUsage,
        periodo: rawUsage.periodo || (optionalString(root.periodo) ?? ""),
        maxTurnosMes: rawUsage.maxTurnosMes ?? plan?.maxTurnosMes ?? null,
        maxProfesionales: rawUsage.maxProfesionales ?? plan?.maxProfesionales ?? null,
      }
    : null;
  return {
    plan,
    subscription,
    usage,
    trialDaysLeft: optionalNumber(root.trialDaysLeft),
    planes: normalizePlans(root.planes),
  };
}

export function normalizeSuperadminBusinesses(data: unknown): SuperadminBusiness[] {
  const root = object(data);
  const source = root.businesses !== undefined ? root.businesses : data;
  return list<unknown>(source)
    .map((value) => {
      const row = object(value);
      const id = optionalString(row.id);
      const name = optionalString(row.name ?? row.nombre);
      const slug = optionalString(row.slug);
      if (!id || !name || !slug) return null;
      const estado = optionalString(row.estado);
      const trialHasta = optionalString(row.trialHasta);
      const subscription =
        parseSubscription(row.subscription) ??
        (estado || trialHasta
          ? parseSubscription({
              planId: row.planId,
              estado,
              trialHasta,
              proximoCobro: row.proximoCobro,
            })
          : null);
      const domains = list<unknown>(row.domains ?? row.dominios)
        .map((domain) => {
          const item = object(domain);
          const hostname = optionalString(item.hostname);
          const domainState = optionalString(item.estado);
          return hostname ? { hostname, estado: domainState ?? "" } : null;
        })
        .filter((domain): domain is { hostname: string; estado: string } => domain !== null);
      return {
        id,
        name,
        slug,
        activa: optionalBoolean(row.activa) ?? true,
        plan: parsePlan(row.plan),
        subscription,
        usage: parseUsage(row.usage ?? row.uso ?? row.usageCounters),
        domains,
        createdAt: optionalString(row.createdAt),
      } satisfies SuperadminBusiness;
    })
    .filter((business): business is SuperadminBusiness => business !== null);
}

export function normalizeAudit(data: unknown): AuditEntry[] {
  const root = object(data);
  const source =
    root.audit ??
    root.entries ??
    root.events ??
    root.actions ??
    root.logs ??
    (Array.isArray(data) ? data : []);
  return list<unknown>(source)
    .map((value) => {
      const row = object(value);
      const id = optionalString(row.id) ?? "";
      const accion = optionalString(row.accion ?? row.action);
      if (!accion) return null;
      const metadata =
        row.metadata && typeof row.metadata === "object" ? object(row.metadata) : null;
      return {
        id,
        actorId: optionalString(row.actorId),
        accion,
        targetBusinessId: optionalString(row.targetBusinessId),
        metadata,
        createdAt: optionalString(row.createdAt),
      } satisfies AuditEntry;
    })
    .filter((entry): entry is AuditEntry => entry !== null);
}

/** Same slug rules as the server (length, characters and reserved names). */
export function slugProblem(slug: string) {
  return checkSlug(slug);
}

export function validSlug(slug: string) {
  return checkSlug(slug) === null;
}

export function useSlugAvailability(slug: string) {
  return useQuery({
    queryKey: ["slug-disponible", slug],
    queryFn: async () => {
      const data = await api<{ disponible: boolean }>(
        `/api/slug-disponible?slug=${encodeURIComponent(slug)}`,
      );
      return data.disponible === true;
    },
    enabled: validSlug(slug),
    retry: false,
    staleTime: 10_000,
  });
}

export function usePlanes() {
  return useQuery({
    queryKey: ["planes"],
    queryFn: async () => normalizePlans(await api<unknown>("/api/planes")),
    staleTime: 60_000,
  });
}

/** Registration creates the account, its session and the trial; the server returns the tenant URL. */
export function useRegistro() {
  return useMutation({
    mutationFn: (input: {
      nombre: string;
      slug: string;
      email: string;
      password: string;
      cuit?: string;
    }) => api<{ url: string }>("/api/registro", { method: "POST", body: input }),
    onSuccess: ({ url }) => {
      if (url) window.location.assign(url);
    },
  });
}

/**
 * Real plan, trial and monthly usage of the signed-in business. If the install doesn't expose
 * the endpoint yet, it falls back to whatever the business payload itself carries, and reports
 * unavailable instead of making up numbers.
 */
export function useBusinessSubscription(businessId: string, business?: Record<string, unknown>) {
  const catalog = usePlanes();
  const subscription = useQuery({
    queryKey: ["businesses", businessId, "subscription"],
    queryFn: async () => {
      try {
        return normalizeSubscriptionOverview(
          await api<unknown>(`/api/businesses/${businessId}/subscription`),
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });

  const fallback = business ? normalizeSubscriptionOverview(business) : null;
  const overview =
    subscription.data ??
    (fallback && (fallback.plan || fallback.subscription || fallback.usage) ? fallback : null);
  return {
    isPending: subscription.isPending || catalog.isPending,
    isError: subscription.isError || catalog.isError,
    error: subscription.error ?? catalog.error,
    unavailable: subscription.isSuccess && overview === null,
    data: {
      plan: overview?.plan ?? null,
      subscription: overview?.subscription ?? null,
      usage: overview?.usage ?? null,
      trialDaysLeft: overview?.trialDaysLeft ?? null,
      planes: catalog.data ?? overview?.planes ?? [],
    } satisfies SubscriptionOverview,
  };
}

/** Asks the server for a real checkout to change the business's plan; never activates it locally. */
export function usePlanCheckout(businessId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) =>
      api<PlanCheckout>(`/api/businesses/${businessId}/subscription/plan`, {
        method: "POST",
        body: { planId },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["businesses", businessId, "subscription"] });
    },
  });
}

export function useSuperadminBusinesses() {
  return useQuery({
    queryKey: ["superadmin", "businesses"],
    queryFn: async () =>
      normalizeSuperadminBusinesses(await api<unknown>("/api/superadmin/businesses")),
    refetchInterval: 60_000,
  });
}

export function useSuperadminAudit() {
  return useQuery({
    queryKey: ["superadmin", "audit"],
    queryFn: async () => normalizeAudit(await api<unknown>("/api/superadmin/audit")),
  });
}

export function useSuperadminMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["superadmin", "businesses"] });
    queryClient.invalidateQueries({ queryKey: ["superadmin", "audit"] });
  };
  const base = "/api/superadmin/businesses";
  return {
    create: useMutation({
      mutationFn: (input: {
        nombre: string;
        slug: string;
        email: string;
        password: string;
        cuit?: string;
      }) => api<unknown>(base, { method: "POST", body: input }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        ...input
      }: {
        id: string;
        activa?: boolean;
        planId?: string;
        trialHasta?: string | null;
        estado?: SubscriptionState;
      }) => api<unknown>(`${base}/${id}`, { method: "PATCH", body: input }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<unknown>(`${base}/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
  };
}
