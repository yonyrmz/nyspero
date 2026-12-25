import type { BusinessUpdateInput } from "@nyspero/core";
import { ExternalLink, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "../../components/toast.tsx";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  CopyField,
  Field,
  Input,
  Spinner,
} from "../../components/ui.tsx";
import { useUpdateBusiness } from "../../lib/businesses.ts";
import { cn } from "../../lib/cn.ts";
import { errorMessage } from "../../lib/forms.ts";
import { useNotificationsPreview, useSendTestEmail } from "../../lib/notifications-preview.ts";
import { useBusinessContext } from "./business.tsx";

/** Real channel status and WhatsApp mode (wa.me by default) for one business. */
export function NotificationsSection() {
  const { t } = useTranslation();
  const { business } = useBusinessContext();
  const preview = useNotificationsPreview(business.id);
  const testEmail = useSendTestEmail(business.id);
  const update = useUpdateBusiness(business.id);
  const savedMode = business.whatsappMode ?? "wa_me";
  const savedPhone = business.phone ?? "";
  const [mode, setMode] = useState(savedMode);
  const [phone, setPhone] = useState(savedPhone);

  useEffect(() => {
    setMode(business.whatsappMode ?? "wa_me");
    setPhone(business.phone ?? "");
  }, [business.whatsappMode, business.phone]);

  const dirty = mode !== savedMode || phone !== savedPhone;
  const save = () => {
    const patch: BusinessUpdateInput = {
      whatsappMode: mode,
      ...(phone !== savedPhone ? { phone: phone.trim() || null } : {}),
    };
    update.mutate(patch, {
      onSuccess: () => {
        toast.success(t("notifications.saved"));
        void preview.refetch();
      },
      onError: (error) => toast.error(errorMessage(t, error)),
    });
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[15px] font-semibold text-zinc-900">{t("notifications.title")}</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-500">{t("notifications.subtitle")}</p>
      </div>

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900">
            {t("notifications.whatsappTitle")}
          </h3>
          <Badge tone={mode === "wa_me" ? "success" : "brand"}>
            {t(`notifications.modes.${mode}`)}
          </Badge>
        </div>
        <p className="text-sm text-zinc-500">{t("notifications.whatsappHint")}</p>

        <div className="grid gap-4 md:grid-cols-2">
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-zinc-800">
              {t("notifications.modeLabel")}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["wa_me", "cloud_api"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={mode === option}
                  onClick={() => setMode(option)}
                  className={cn(
                    "rounded-lg border p-3 text-left text-sm font-medium transition-colors",
                    mode === option
                      ? "border-brand-500 bg-brand-50/50 text-zinc-900 ring-1 ring-brand-500"
                      : "border-zinc-200 text-zinc-700 hover:border-zinc-300",
                  )}
                >
                  {t(`notifications.modes.${option}`)}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label={t("notifications.phoneLabel")} hint={t("notifications.phoneHint")}>
            {(props) => (
              <Input
                {...props}
                type="tel"
                value={phone}
                placeholder="+54 11 2345-6789"
                onChange={(event) => setPhone(event.target.value)}
              />
            )}
          </Field>
        </div>

        {dirty && (
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setMode(savedMode);
                setPhone(savedPhone);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button loading={update.isPending} onClick={save}>
              {t("notifications.save")}
            </Button>
          </div>
        )}

        {preview.isPending ? (
          <Spinner />
        ) : preview.isError ? (
          <Alert>{errorMessage(t, preview.error)}</Alert>
        ) : (
          <div className="space-y-3 border-t border-zinc-100 pt-4">
            <div>
              <p className="text-sm font-medium text-zinc-800">{t("notifications.previewTitle")}</p>
              <p className="mt-0.5 text-xs text-zinc-500">{t("notifications.previewHint")}</p>
            </div>
            {preview.data?.waMeUrl ? (
              <div className="space-y-3">
                <CopyField value={preview.data.waMeUrl} label={t("notifications.previewTitle")} />
                {preview.data.waMeText && (
                  <pre className="overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-zinc-700">
                    {preview.data.waMeText}
                  </pre>
                )}
                <a
                  href={preview.data.waMeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  <ExternalLink className="size-4" aria-hidden />
                  {t("notifications.openWaMe")}
                </a>
              </div>
            ) : (
              <p className="text-sm text-zinc-500">{t("notifications.noWaMeUrl")}</p>
            )}
          </div>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900">{t("notifications.emailTitle")}</h3>
            <Badge tone={preview.data?.emailConfigured ? "success" : "warning"}>
              {preview.data?.emailConfigured
                ? t("notifications.configured")
                : t("notifications.notConfigured")}
            </Badge>
          </div>
          <p className="text-sm leading-relaxed text-zinc-600">
            {preview.data?.emailConfigured
              ? t("notifications.emailConfigured")
              : t("notifications.emailNotConfigured")}
          </p>
          {testEmail.isError && <Alert>{errorMessage(t, testEmail.error)}</Alert>}
          {testEmail.isSuccess && <Alert tone="success">{t("notifications.testEmailSent")}</Alert>}
          <Button
            variant="secondary"
            size="sm"
            loading={testEmail.isPending}
            disabled={!preview.data?.emailConfigured}
            onClick={() =>
              testEmail.mutate(undefined, {
                onError: (error) => toast.error(errorMessage(t, error)),
              })
            }
          >
            <Send className="size-4" aria-hidden />
            {t("notifications.sendTestEmail")}
          </Button>
        </Card>

        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900">
              {t("notifications.googleTitle")}
            </h3>
            <Badge tone={preview.data?.googleEnabled ? "success" : "neutral"}>
              {preview.data?.googleEnabled
                ? t("notifications.enabled")
                : t("notifications.disabled")}
            </Badge>
          </div>
          <p className="text-sm leading-relaxed text-zinc-600">
            {preview.data?.googleEnabled
              ? t("notifications.googleEnabled")
              : t("notifications.googleDisabled")}
          </p>
        </Card>
      </div>
    </section>
  );
}
