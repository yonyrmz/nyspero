import { ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import { LanguageSwitcher, Logo } from "../components/brand.tsx";
import { useConfirm } from "../components/confirm.tsx";
import { Modal, PageHeader, PageTabs, PasswordInput, Toggle } from "../components/controls.tsx";
import { type Column, DataTable } from "../components/data-table.tsx";
import { toast } from "../components/toast.tsx";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  Field,
  Input,
  Select,
  Spinner,
} from "../components/ui.tsx";
import { apiFieldErrors, errorMessage, fieldMessage } from "../lib/forms.ts";
import { useHost } from "../lib/host.ts";
import { formatDate } from "../lib/locale.ts";
import {
  type AuditEntry,
  type Plan,
  type SubscriptionState,
  type SuperadminBusiness,
  usePlanes,
  useSlugAvailability,
  useSuperadminAudit,
  useSuperadminBusinesses,
  useSuperadminMutations,
} from "../lib/saas.ts";
import { useLogout, useMe } from "../lib/session.ts";
import { useAppTheme } from "../lib/theme.ts";

const TABS = ["businesses", "audit"] as const;
const STATES: SubscriptionState[] = ["trial", "activa", "morosa", "cancelada"];

const STATE_TONE: Record<SubscriptionState, "brand" | "success" | "warning" | "danger"> = {
  trial: "brand",
  activa: "success",
  morosa: "warning",
  cancelada: "danger",
};

/** Superadmin console on the apex: real businesses, plans, trials, usage and audit trail. */
export function SuperadminPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "es";
  useAppTheme();
  const host = useHost();
  const me = useMe();
  const logout = useLogout();
  const confirm = useConfirm();
  const [tab, setTab] = useState<(typeof TABS)[number]>("businesses");
  const businesses = useSuperadminBusinesses();
  const audit = useSuperadminAudit();
  const planes = usePlanes();
  const mutations = useSuperadminMutations();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SuperadminBusiness | null>(null);

  if (host.isPending || me.isPending) return <Spinner className="min-h-screen" />;
  if (host.data?.slug || !host.data?.isApex) return <Navigate to="/" replace />;
  if (!me.data) return <Navigate to="/login" replace />;
  if (me.data.role !== "superadmin" && me.data.role !== "owner") {
    return (
      <div className="mx-auto max-w-xl space-y-4 px-4 py-20">
        <Alert>{t("superadmin.forbidden")}</Alert>
        <Link to="/admin" className={buttonClass({ variant: "secondary" })}>
          {t("common.back")}
        </Link>
      </div>
    );
  }

  const catalog = planes.data ?? [];
  // The list may carry only planId; enrich with the real catalog so plan and limits are shown.
  const rows = (businesses.data ?? []).map((row) => {
    const plan =
      row.plan ?? catalog.find((candidate) => candidate.id === row.subscription?.planId) ?? null;
    return {
      ...row,
      plan,
      usage: row.usage
        ? { ...row.usage, maxTurnosMes: row.usage.maxTurnosMes ?? plan?.maxTurnosMes ?? null }
        : null,
    };
  });
  const activeCount = rows.filter((row) => row.activa).length;
  const trialCount = rows.filter((row) => row.subscription?.estado === "trial").length;
  const turnosMonth = rows.reduce((sum, row) => sum + (row.usage?.turnosCreados ?? 0), 0);

  const columns: Column<SuperadminBusiness>[] = [
    {
      key: "business",
      header: t("superadmin.colBusiness"),
      cell: (row) => (
        <div className="min-w-0 max-w-xs">
          <div className="truncate font-medium text-zinc-900">{row.name}</div>
          <div className="truncate font-mono text-[13px] text-zinc-500">{row.slug}</div>
        </div>
      ),
    },
    {
      key: "plan",
      header: t("superadmin.colPlan"),
      className: "whitespace-nowrap",
      cell: (row) => row.plan?.nombre ?? t("superadmin.noPlan"),
    },
    {
      key: "status",
      header: t("superadmin.colStatus"),
      className: "whitespace-nowrap",
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {row.activa ? (
            <Badge tone="success">{t("superadmin.active")}</Badge>
          ) : (
            <Badge tone="danger">{t("superadmin.suspended")}</Badge>
          )}
          {row.subscription && (
            <Badge tone={STATE_TONE[row.subscription.estado]}>
              {t(`billing.states.${row.subscription.estado}`)}
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: "trial",
      header: t("superadmin.colTrial"),
      className: "hidden md:table-cell whitespace-nowrap",
      cell: (row) =>
        row.subscription?.trialHasta
          ? formatDate(row.subscription.trialHasta, language)
          : t("superadmin.noTrial"),
    },
    {
      key: "usage",
      header: t("superadmin.colUsage"),
      className: "hidden lg:table-cell whitespace-nowrap tabular-nums",
      cell: (row) =>
        row.usage
          ? t("superadmin.turnosUsed", {
              used: row.usage.turnosCreados,
              max: row.usage.maxTurnosMes ?? row.plan?.maxTurnosMes ?? "—",
            })
          : "—",
    },
    {
      key: "domains",
      header: t("superadmin.colDomains"),
      className: "hidden xl:table-cell",
      cell: (row) =>
        row.domains.length === 0
          ? t("superadmin.noDomains")
          : row.domains.map((domain) => domain.hostname).join(", "),
    },
    {
      key: "actions",
      header: t("superadmin.colActions"),
      className: "text-right whitespace-nowrap",
      cell: (row) => (
        <div className="flex items-center justify-end gap-2">
          <Toggle
            checked={row.activa}
            disabled={mutations.update.isPending}
            label={t("superadmin.toggleActive", { name: row.name })}
            onChange={(next) => {
              mutations.update.mutate(
                { id: row.id, activa: next },
                {
                  onSuccess: () =>
                    toast.success(t(next ? "superadmin.activated" : "superadmin.suspendedToast")),
                  onError: (error) => toast.error(errorMessage(t, error)),
                },
              );
            }}
          />
          <Button size="sm" variant="secondary" onClick={() => setEditing(row)}>
            {t("common.edit")}
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={async () => {
              const ok = await confirm({
                title: t("superadmin.deleteTitle", { name: row.name }),
                description: t("superadmin.deleteBody"),
                confirmLabel: t("superadmin.deleteConfirm"),
                tone: "danger",
                requireText: row.name,
              });
              if (!ok) return;
              mutations.remove.mutate(row.id, {
                onSuccess: () => toast.success(t("superadmin.deleted")),
                onError: (error) => toast.error(errorMessage(t, error)),
              });
            }}
          >
            {t("common.delete")}
          </Button>
        </div>
      ),
    },
  ];

  const auditColumns: Column<AuditEntry>[] = [
    {
      key: "date",
      header: t("superadmin.colDate"),
      className: "whitespace-nowrap",
      cell: (entry) => (entry.createdAt ? formatDate(entry.createdAt, language) : "—"),
    },
    {
      key: "action",
      header: t("superadmin.colAction"),
      cell: (entry) => <span className="font-mono text-[13px]">{entry.accion}</span>,
    },
    {
      key: "target",
      header: t("superadmin.colTarget"),
      className: "hidden sm:table-cell font-mono text-[13px]",
      cell: (entry) => entry.targetBusinessId ?? "—",
    },
    {
      key: "actor",
      header: t("superadmin.colActor"),
      className: "hidden md:table-cell font-mono text-[13px]",
      cell: (entry) => entry.actorId ?? "—",
    },
    {
      key: "metadata",
      header: t("superadmin.colMetadata"),
      className: "hidden lg:table-cell max-w-xs truncate font-mono text-[12px] text-zinc-500",
      cell: (entry) => (entry.metadata ? JSON.stringify(entry.metadata) : "—"),
    },
  ];

  return (
    <div className="min-h-dvh bg-zinc-50">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-zinc-200 bg-white px-4 sm:px-6">
        <Logo />
        <span className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700">
          <ShieldCheck className="size-3.5" aria-hidden />
          {t("superadmin.title")}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Link to="/admin" className={buttonClass({ variant: "ghost", size: "sm" })}>
            {t("superadmin.adminPanel")}
          </Link>
          <LanguageSwitcher />
          <Button variant="secondary" size="sm" onClick={() => logout.mutate()}>
            {t("nav.logout")}
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <PageHeader title={t("superadmin.title")} subtitle={t("superadmin.subtitle")} />

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Metric label={t("superadmin.metrics.total")} value={rows.length} />
          <Metric label={t("superadmin.metrics.active")} value={activeCount} />
          <Metric label={t("superadmin.metrics.suspended")} value={rows.length - activeCount} />
          <Metric label={t("superadmin.metrics.trial")} value={trialCount} />
          <Metric label={t("superadmin.metrics.turnosMonth")} value={turnosMonth} />
        </div>

        <PageTabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "businesses", label: t("superadmin.tabs.businesses") },
            { value: "audit", label: t("superadmin.tabs.audit") },
          ]}
        />

        {tab === "businesses" && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button onClick={() => setCreating(true)}>{t("superadmin.newBusiness")}</Button>
            </div>
            {businesses.isError ? (
              <Alert>{errorMessage(t, businesses.error)}</Alert>
            ) : businesses.isPending ? (
              <Spinner />
            ) : (
              <DataTable
                columns={columns}
                rows={rows}
                rowKey={(row) => row.id}
                searchPlaceholder={t("superadmin.search")}
                matches={(row, query) =>
                  row.name.toLowerCase().includes(query) ||
                  row.slug.includes(query) ||
                  row.domains.some((domain) => domain.hostname.includes(query))
                }
                empty={t("superadmin.empty")}
              />
            )}
          </div>
        )}

        {tab === "audit" &&
          (audit.isError ? (
            <Alert>{errorMessage(t, audit.error)}</Alert>
          ) : audit.isPending ? (
            <Spinner />
          ) : (
            <DataTable
              columns={auditColumns}
              rows={audit.data ?? []}
              rowKey={(entry) => entry.id || entry.createdAt || entry.accion}
              empty={t("superadmin.auditEmpty")}
              pageSize={20}
            />
          ))}
      </main>

      {creating && (
        <CreateBusinessModal onClose={() => setCreating(false)} create={mutations.create} />
      )}
      {editing && (
        <EditBusinessModal
          business={editing}
          planes={planes.data ?? []}
          onClose={() => setEditing(null)}
          update={mutations.update}
        />
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 tabular-nums">
        {value}
      </p>
    </Card>
  );
}

type Mutations = ReturnType<typeof useSuperadminMutations>;

function CreateBusinessModal({
  onClose,
  create,
}: {
  onClose: () => void;
  create: Mutations["create"];
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState({
    nombre: "",
    slug: "",
    email: "",
    password: "",
    cuit: "",
  });
  const [slugEdited, setSlugEdited] = useState(false);
  const [debouncedSlug, setDebouncedSlug] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSlug(values.slug.trim()), 300);
    return () => clearTimeout(timer);
  }, [values.slug]);
  const availability = useSlugAvailability(debouncedSlug);
  const slug = values.slug.trim();
  const taken = availability.isSuccess && availability.data === false && debouncedSlug === slug;
  const checking = availability.isFetching && debouncedSlug === slug;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (taken || checking) return;
    create.mutate(
      {
        nombre: values.nombre.trim(),
        slug,
        email: values.email.trim(),
        password: values.password,
        ...(values.cuit.trim() ? { cuit: values.cuit.trim() } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("superadmin.created"));
          onClose();
        },
        onError: (error) => toast.error(errorMessage(t, error)),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("superadmin.newTitle")}
      description={t("superadmin.newHint")}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {create.isError && <Alert>{errorMessage(t, create.error)}</Alert>}
        <Field
          label={t("fields.businessName")}
          error={fieldMessage(t, "nombre", apiFieldErrors(create.error).nombre)}
        >
          {(props) => (
            <Input
              {...props}
              value={values.nombre}
              onChange={(event) => {
                const nombre = event.target.value;
                setValues((current) => ({
                  ...current,
                  nombre,
                  slug: slugEdited
                    ? current.slug
                    : nombre
                        .toLowerCase()
                        .normalize("NFD")
                        .replace(/[\u0300-\u036f]/g, "")
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-|-$/g, ""),
                }));
              }}
            />
          )}
        </Field>
        <Field
          label={t("fields.slug")}
          hint={checking ? t("registro.slugChecking") : t("registro.slugHint")}
          error={taken ? t("registro.slugTaken") : undefined}
        >
          {(props) => (
            <Input
              {...props}
              value={values.slug}
              onChange={(event) => {
                setSlugEdited(true);
                setValues((current) => ({
                  ...current,
                  slug: event.target.value.trim().toLowerCase(),
                }));
              }}
            />
          )}
        </Field>
        <Field
          label={t("fields.email")}
          error={fieldMessage(t, "email", apiFieldErrors(create.error).email)}
        >
          {(props) => (
            <Input
              {...props}
              type="email"
              value={values.email}
              onChange={(event) =>
                setValues((current) => ({ ...current, email: event.target.value }))
              }
            />
          )}
        </Field>
        <Field
          label={t("fields.password")}
          hint={t("fields.passwordHint")}
          error={fieldMessage(t, "password", apiFieldErrors(create.error).password)}
        >
          {(props) => (
            <PasswordInput
              {...props}
              autoComplete="new-password"
              value={values.password}
              onChange={(event) =>
                setValues((current) => ({ ...current, password: event.target.value }))
              }
            />
          )}
        </Field>
        <Field label={t("registro.cuit")} optional>
          {(props) => (
            <Input
              {...props}
              value={values.cuit}
              onChange={(event) =>
                setValues((current) => ({ ...current, cuit: event.target.value }))
              }
            />
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            loading={create.isPending}
            disabled={availability.data !== true || debouncedSlug !== slug || checking}
          >
            {t("superadmin.newBusiness")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function EditBusinessModal({
  business,
  planes,
  onClose,
  update,
}: {
  business: SuperadminBusiness;
  planes: Plan[];
  onClose: () => void;
  update: Mutations["update"];
}) {
  const { t } = useTranslation();
  const [planId, setPlanId] = useState(business.plan?.id ?? "");
  const [trialHasta, setTrialHasta] = useState(
    business.subscription?.trialHasta?.slice(0, 10) ?? "",
  );
  const [estado, setEstado] = useState<SubscriptionState | "">(business.subscription?.estado ?? "");

  const save = (event: FormEvent) => {
    event.preventDefault();
    const input: {
      id: string;
      planId?: string;
      trialHasta?: string | null;
      estado?: SubscriptionState;
    } = { id: business.id };
    if (planId && planId !== (business.plan?.id ?? "")) input.planId = planId;
    const originalTrial = business.subscription?.trialHasta?.slice(0, 10) ?? "";
    if (trialHasta !== originalTrial) {
      // The API expects an ISO datetime with offset, not a bare date.
      input.trialHasta = trialHasta ? `${trialHasta}T23:59:59-03:00` : null;
    }
    if (estado && estado !== business.subscription?.estado) input.estado = estado;
    if (Object.keys(input).length === 1) {
      onClose();
      return;
    }
    update.mutate(input, {
      onSuccess: () => {
        toast.success(t("common.saved"));
        onClose();
      },
      onError: (error) => toast.error(errorMessage(t, error)),
    });
  };

  return (
    <Modal open onClose={onClose} title={business.name} description={t("superadmin.editHint")}>
      <form onSubmit={save} className="space-y-4">
        {update.isError && <Alert>{errorMessage(t, update.error)}</Alert>}
        <Field label={t("superadmin.form.plan")}>
          {(props) => (
            <Select {...props} value={planId} onChange={(event) => setPlanId(event.target.value)}>
              <option value="">{t("superadmin.noPlan")}</option>
              {planes.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.nombre}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("superadmin.form.trialHasta")}>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={trialHasta}
              onChange={(event) => setTrialHasta(event.target.value)}
            />
          )}
        </Field>
        <Field label={t("superadmin.form.subscriptionState")}>
          {(props) => (
            <Select
              {...props}
              value={estado}
              onChange={(event) => setEstado(event.target.value as SubscriptionState | "")}
            >
              <option value="">{t("superadmin.noSubscription")}</option>
              {STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`billing.states.${state}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={update.isPending}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
