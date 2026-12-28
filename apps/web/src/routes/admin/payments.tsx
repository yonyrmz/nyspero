import { formatPrice, paymentConnectionSchema } from "@nyspero/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useConfirm } from "../../components/confirm.tsx";
import { PasswordInput, SettingsCard } from "../../components/controls.tsx";
import { toast } from "../../components/toast.tsx";
import { Alert, Badge, Button, CopyField, Field, Spinner } from "../../components/ui.tsx";
import { api, type PaymentOverview } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { errorMessage, type FieldErrors, fieldMessage, validate } from "../../lib/forms.ts";
import { usePaymentMutations, usePayments } from "../../lib/payments.ts";
import { useBusinessContext } from "./business.tsx";

/** On/off control with a 44px target, matching the switches in the rest of the panel. */
function QrToggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-zinc-50/60 px-4 py-3">
      <p className="min-w-0 text-sm font-medium text-zinc-900">{label}</p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
      >
        <span
          className={cn(
            "relative block h-5 w-9 rounded-full transition-colors",
            checked ? "bg-brand-600" : "bg-zinc-200",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform",
              checked && "translate-x-4",
            )}
          />
        </span>
      </button>
    </div>
  );
}

/** Settings → Payments: the Mercado Pago account customers pay into from the booking page. */
export function PaymentsTab() {
  const { t } = useTranslation();
  const { business } = useBusinessContext();
  const payments = usePayments(business.id);
  const { connect, disconnect } = usePaymentMutations(business.id);
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const qr = useMutation({
    mutationFn: (qrEnabled: boolean) =>
      api<PaymentOverview>(`/api/businesses/${business.id}/payments`, {
        method: "PUT",
        body: { qrEnabled },
      }),
    onSuccess: (overview) => {
      queryClient.setQueryData(["businesses", business.id, "payments"], overview);
      toast.success(t("settings.qrDepositSaved"));
    },
    onError: (error) => toast.error(errorMessage(t, error)),
  });
  const [accessToken, setAccessToken] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});

  if (payments.isPending) return <Spinner />;
  if (payments.isError) return <Alert>{errorMessage(t, payments.error)}</Alert>;
  const { connection, webhookUrl, refunds } = payments.data;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = validate(paymentConnectionSchema, { accessToken });
    setErrors(result.errors ?? {});
    if (!result.data) return;
    connect.mutate(result.data, {
      onSuccess: () => {
        setAccessToken("");
        toast.success(t("paymentSettings.connected"));
      },
    });
  };

  const remove = async () => {
    const ok = await confirm({
      title: t("paymentSettings.disconnectTitle"),
      description: t("paymentSettings.disconnectBody"),
      confirmLabel: t("paymentSettings.disconnect"),
      tone: "danger",
    });
    if (!ok) return;
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success(t("paymentSettings.disconnected")),
      onError: (error) => toast.error(errorMessage(t, error)),
    });
  };

  return (
    <div className="space-y-5">
      <SettingsCard
        title={t("paymentSettings.title")}
        description={t("paymentSettings.description")}
      >
        {connection ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-500">
                <CreditCard className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-900">
                  {connection.accountName ?? connection.accountId}
                </p>
                <p className="text-[13px] text-zinc-500">
                  {t("paymentSettings.accountId", { id: connection.accountId })}
                </p>
              </div>
              <Badge tone={connection.testMode ? "warning" : "success"}>
                {t(connection.testMode ? "paymentSettings.test" : "paymentSettings.live")}
              </Badge>
            </div>
            <Button variant="secondary" loading={disconnect.isPending} onClick={remove}>
              {t("paymentSettings.disconnect")}
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            {connect.isError && <Alert>{errorMessage(t, connect.error)}</Alert>}
            <div className="rounded-lg bg-zinc-50 px-4 py-3 text-sm text-zinc-600">
              <p className="font-medium text-zinc-900">{t("paymentSettings.guideTitle")}</p>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                <li>{t("paymentSettings.guideStep1")}</li>
                <li>{t("paymentSettings.guideStep2")}</li>
                <li>{t("paymentSettings.guideStep3")}</li>
                <li>{t("paymentSettings.guideStep4")}</li>
              </ol>
              <a
                href="https://www.mercadopago.com/developers/panel/app"
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block font-medium text-brand-700 hover:underline"
              >
                {t("paymentSettings.guideLink")}
              </a>
            </div>
            <Field
              label={t("paymentSettings.token")}
              hint={t("paymentSettings.tokenHint")}
              error={fieldMessage(t, "accessToken", errors.accessToken)}
            >
              {(props) => (
                <PasswordInput
                  {...props}
                  autoComplete="off"
                  value={accessToken}
                  onChange={(event) => setAccessToken(event.target.value)}
                />
              )}
            </Field>
            <Button type="submit" loading={connect.isPending}>
              {t("paymentSettings.connect")}
            </Button>
          </form>
        )}
      </SettingsCard>
      {connection && (
        <>
          <SettingsCard
            title={t("paymentSettings.nextTitle")}
            description={t("paymentSettings.nextBody")}
          >
            <Link
              to="../services"
              relative="path"
              className="text-sm font-medium text-brand-700 hover:underline"
            >
              {t("paymentSettings.nextLink")}
            </Link>
          </SettingsCard>
          <SettingsCard
            title={t("paymentSettings.webhookTitle")}
            description={t("paymentSettings.webhookHint")}
          >
            <CopyField label={t("paymentSettings.webhook")} value={webhookUrl} />
          </SettingsCard>
          <SettingsCard
            title={t("settings.qrDepositTitle")}
            description={t("settings.qrDepositHint")}
          >
            <div className="space-y-4">
              <QrToggle
                checked={connection.qrEnabled ?? false}
                label={t("settings.qrDepositToggle")}
                disabled={qr.isPending}
                onChange={(qrEnabled) => qr.mutate(qrEnabled)}
              />
              <div>
                <p className="mb-2 text-[13px] text-zinc-500">
                  {t("settings.qrDepositWebhookHint")}
                </p>
                <CopyField label={t("paymentSettings.webhook")} value={webhookUrl} />
              </div>
            </div>
          </SettingsCard>
        </>
      )}
      {refunds.length > 0 && (
        <SettingsCard
          title={t("paymentSettings.refundsTitle")}
          description={t("paymentSettings.refundsDescription")}
        >
          <ul className="divide-y divide-zinc-100">
            {refunds.map((refund) => (
              <li key={refund.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-zinc-900">
                    {[refund.firstName, refund.lastName].filter(Boolean).join(" ") || refund.code}
                  </p>
                  <p className="text-[13px] text-zinc-500">
                    {formatPrice(refund.amount, refund.currency)}
                  </p>
                </div>
                <Badge tone={refund.status === "refunded" ? "success" : "warning"}>
                  {t(
                    refund.status === "refunded"
                      ? "paymentSettings.refundDone"
                      : "paymentSettings.refundPending",
                  )}
                </Badge>
              </li>
            ))}
          </ul>
          {refunds.some((refund) => refund.status === "refunding") && (
            <p className="mt-2 text-[13px] text-zinc-500">
              {t("paymentSettings.refundPendingHint")}
            </p>
          )}
        </SettingsCard>
      )}
    </div>
  );
}
