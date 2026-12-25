import { formatPrice } from "@nyspero/core";
import { Check, ExternalLink, Minus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, buttonClass, Card, Spinner } from "../../components/ui.tsx";
import { ApiError, type Business } from "../../lib/api.ts";
import { errorMessage } from "../../lib/forms.ts";
import { formatDate } from "../../lib/locale.ts";
import {
  type Plan,
  type PlanCheckout,
  type SubscriptionState,
  useBusinessSubscription,
  usePlanCheckout,
} from "../../lib/saas.ts";

const STATE_TONE: Record<SubscriptionState, "brand" | "success" | "warning" | "danger"> = {
  trial: "brand",
  activa: "success",
  morosa: "warning",
  cancelada: "danger",
};

function trialDaysLeft(trialHasta: string | null) {
  if (!trialHasta) return null;
  const end = Date.parse(trialHasta);
  if (Number.isNaN(end)) return null;
  return Math.max(0, Math.ceil((end - Date.now()) / 86_400_000));
}

function Feature({ value, label }: { value: boolean; label: string }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-zinc-600">
      {value ? (
        <Check className="size-4 text-emerald-600" aria-hidden />
      ) : (
        <Minus className="size-4 text-zinc-300" aria-hidden />
      )}
      {label}
      <span className="sr-only">{value ? t("billing.included") : t("billing.notIncluded")}</span>
    </span>
  );
}

function PlanCard({
  plan,
  current,
  onSelect,
  pending,
}: {
  plan: Plan;
  current: boolean;
  onSelect: (plan: Plan) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Card className={current ? "border-brand-300 ring-1 ring-brand-200" : undefined}>
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-zinc-900">{plan.nombre}</h4>
          {current && <Badge tone="brand">{t("billing.currentPlan")}</Badge>}
        </div>
        <p className="text-xl font-semibold tracking-tight text-zinc-900 tabular-nums">
          {formatPrice(plan.precioMensualARS, "ARS")}
          <span className="ml-1 text-xs font-normal text-zinc-500">/ {t("billing.month")}</span>
        </p>
        <div className="flex flex-col gap-1.5 border-t border-zinc-100 pt-3">
          <p className="text-[13px] text-zinc-600">
            {t("billing.maxProfessionals")}:{" "}
            <strong className="font-medium text-zinc-900">
              {plan.maxProfesionales === null ? t("billing.unlimited") : plan.maxProfesionales}
            </strong>
          </p>
          <p className="text-[13px] text-zinc-600">
            {t("billing.maxTurnosMes")}:{" "}
            <strong className="font-medium text-zinc-900">
              {plan.maxTurnosMes === null ? t("billing.unlimited") : plan.maxTurnosMes}
            </strong>
          </p>
          <Feature value={plan.dominioPropio} label={t("billing.featureDomain")} />
          <Feature value={plan.whatsappCloud} label={t("billing.featureWhatsapp")} />
          <Feature value={plan.googleCalendar} label={t("billing.featureCalendar")} />
        </div>
        {!current && (
          <Button
            size="sm"
            className="mt-4 w-full"
            loading={pending}
            onClick={() => onSelect(plan)}
          >
            {t("billing.choosePlan")}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Settings → Plan y facturación: real plan, trial and monthly usage; no simulated payments. */
export function BillingTab({ business }: { business: Business }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "es";
  const overview = useBusinessSubscription(
    business.id,
    business as unknown as Record<string, unknown>,
  );
  const change = usePlanCheckout(business.id);
  const [selectingPlanId, setSelectingPlanId] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<{ plan: Plan; result: PlanCheckout } | null>(null);
  if (overview.isPending) return <Spinner />;

  const { plan, subscription, usage, planes, trialDaysLeft: reportedDays } = overview.data;
  const days = reportedDays ?? (subscription ? trialDaysLeft(subscription.trialHasta) : null);
  const maxTurnos = usage?.maxTurnosMes ?? plan?.maxTurnosMes ?? null;
  const used = usage?.turnosCreados ?? 0;
  const percent =
    maxTurnos && maxTurnos > 0 ? Math.min(100, Math.round((used / maxTurnos) * 100)) : 0;
  const blocked =
    subscription && subscription.estado !== "trial" && subscription.estado !== "activa";
  const limitReached = maxTurnos !== null && used >= maxTurnos;
  const errorCode = change.error instanceof ApiError ? change.error.code : null;
  const mpNotConfigured = errorCode === "mercadopago_not_configured";
  // subscription_required and plan_limit_reached are already shown in the alerts above.
  const otherChangeError =
    change.error !== null &&
    !mpNotConfigured &&
    errorCode !== "subscription_required" &&
    errorCode !== "plan_limit_reached";
  const checkoutUrl =
    checkout && /^https?:\/\//i.test(checkout.result.checkoutUrl)
      ? checkout.result.checkoutUrl
      : null;

  const choosePlan = (plan: Plan) => {
    setCheckout(null);
    setSelectingPlanId(plan.id);
    change.reset();
    change.mutate(plan.id, {
      onSuccess: (result) => setCheckout({ plan, result }),
    });
  };

  return (
    <div className="space-y-6">
      {overview.isError && <Alert>{errorMessage(t, overview.error)}</Alert>}
      {overview.unavailable && <Alert tone="info">{t("billing.dataUnavailable")}</Alert>}
      {blocked && <Alert>{t("errors.subscription_required")}</Alert>}
      {limitReached && <Alert>{t("errors.plan_limit_reached")}</Alert>}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
            {t("billing.plan")}
          </p>
          <p className="mt-2 text-lg font-semibold text-zinc-900">
            {plan?.nombre ?? t("billing.noPlan")}
          </p>
          {plan && (
            <p className="mt-0.5 text-sm text-zinc-500 tabular-nums">
              {formatPrice(plan.precioMensualARS, "ARS")} / {t("billing.month")}
            </p>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
            {t("billing.subscription")}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={subscription ? STATE_TONE[subscription.estado] : "neutral"}>
              {subscription
                ? t(`billing.states.${subscription.estado}`)
                : t("billing.noSubscription")}
            </Badge>
          </div>
          {subscription?.trialHasta && (
            <p className="mt-2 text-sm text-zinc-600">
              {days !== null && t("billing.trialDaysLeft", { days })} ·{" "}
              {formatDate(subscription.trialHasta, language)}
            </p>
          )}
          {subscription?.proximoCobro && (
            <p className="mt-1 text-sm text-zinc-500">
              {t("billing.nextCharge")}: {formatDate(subscription.proximoCobro, language)}
            </p>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
            {t("billing.usage")}
          </p>
          <p className="mt-2 text-lg font-semibold text-zinc-900 tabular-nums">
            {usage ? usage.turnosCreados : "—"}
            {maxTurnos !== null && (
              <span className="text-sm font-normal text-zinc-500"> / {maxTurnos}</span>
            )}
          </p>
          <p className="text-sm text-zinc-500">{t("billing.turnosThisMonth")}</p>
          {maxTurnos !== null && (
            <div
              role="progressbar"
              aria-valuenow={used}
              aria-valuemin={0}
              aria-valuemax={maxTurnos}
              aria-label={t("billing.turnosThisMonth")}
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100"
            >
              <div
                className={percent >= 100 ? "h-full bg-red-500" : "h-full bg-brand-600"}
                style={{ width: `${percent}%` }}
              />
            </div>
          )}
          {usage?.periodo && (
            <p className="mt-2 text-xs text-zinc-400 tabular-nums">{usage.periodo}</p>
          )}
          {usage && (
            <p className="mt-1 text-xs text-zinc-500 tabular-nums">
              {t("billing.avisosEnviados")}: {usage.avisosEnviados}
            </p>
          )}
        </Card>
      </div>

      {mpNotConfigured && <Alert>{t("errors.mercadopago_not_configured")}</Alert>}
      {otherChangeError && <Alert>{errorMessage(t, change.error)}</Alert>}
      {checkout && (
        <Alert tone="info">
          {checkoutUrl ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>
                {t("billing.checkoutReady", {
                  plan: checkout.plan.nombre,
                  amount: formatPrice(checkout.result.amount, checkout.result.currency),
                })}
              </p>
              <a
                href={checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass({ variant: "primary", size: "sm" })}
              >
                <ExternalLink className="size-4" aria-hidden />
                {t("billing.goToCheckout")}
              </a>
            </div>
          ) : (
            <p>{t("billing.checkoutUnavailable")}</p>
          )}
        </Alert>
      )}

      {planes.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-zinc-900">{t("billing.catalog")}</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {planes.map((candidate) => (
              <PlanCard
                key={candidate.id}
                plan={candidate}
                current={candidate.id === plan?.id}
                onSelect={choosePlan}
                pending={change.isPending && selectingPlanId === candidate.id}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
