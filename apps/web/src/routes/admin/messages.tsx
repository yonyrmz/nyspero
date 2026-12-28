import { WHATSAPP_TEMPLATES, whatsappVariableNames } from "@nyspero/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  MessageSquareText,
  Send,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useConfirm } from "../../components/confirm.tsx";
import { EmptyState, SettingsCard } from "../../components/controls.tsx";
import { type Column, DataTable } from "../../components/data-table.tsx";
import { toast } from "../../components/toast.tsx";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Field,
  Input,
  Select,
  Textarea,
} from "../../components/ui.tsx";
import type {
  AppointmentStatus,
  Business,
  MessageCampaign,
  MessageCampaignStatus,
  MessageChannel,
  MessageDelivery,
  MessageDeliveryStatus,
  MessageReason,
  MessageRecipient,
  MessageSegment,
  WhatsappTemplate,
} from "../../lib/api.ts";
import { useServices } from "../../lib/catalog.ts";
import { cn } from "../../lib/cn.ts";
import { errorMessage } from "../../lib/forms.ts";
import {
  formatMessageDate,
  formatSegmentSummary,
  insertVariable,
  MESSAGE_REASONS,
  MESSAGE_VARIABLES,
  type MessageVariable,
  messageOptOutFooter,
  messageValues,
  reasonDefaultMessage,
  renderMessage,
  renderTemplateBody,
  safeWhatsappUrl,
  segmentForCreate,
  usableWhatsappTemplates,
  useBusinessWhatsapp,
  useBusinessWhatsappTemplates,
  useMessageCampaigns,
  useMessageDeliveries,
  useMessageMutations,
  useMessagePreview,
  waMeLink,
  whatsappTemplateKey,
} from "../../lib/messages.ts";

const CHANNELS: MessageChannel[] = ["wa_me", "whatsapp"];
const STEPS = [1, 2, 3] as const;
const STEP_TITLE_KEYS = [
  "messages.steps.announceTitle",
  "messages.steps.recipientsTitle",
  "messages.steps.sendTitle",
] as const;
const REASON_TITLE_KEYS: Record<
  MessageReason,
  | "messages.reason.specialServiceTitle"
  | "messages.reason.vacationsTitle"
  | "messages.reason.otherTitle"
> = {
  special_service: "messages.reason.specialServiceTitle",
  vacations: "messages.reason.vacationsTitle",
  other: "messages.reason.otherTitle",
};
const REASON_HINT_KEYS: Record<
  MessageReason,
  | "messages.reason.specialServiceHint"
  | "messages.reason.vacationsHint"
  | "messages.reason.otherHint"
> = {
  special_service: "messages.reason.specialServiceHint",
  vacations: "messages.reason.vacationsHint",
  other: "messages.reason.otherHint",
};
type Step = (typeof STEPS)[number];
const APPOINTMENT_STATUSES: AppointmentStatus[] = [
  "confirmed",
  "pending_payment",
  "cancelled",
  "no_show",
  "en_espera",
  "en_atencion",
  "completado",
];
const PREVIEW_LIMIT = 8;
const MAX_CHATS_OPENED = 10;

type BadgeTone = "neutral" | "success" | "warning" | "brand" | "danger";

function campaignTone(status: MessageCampaignStatus): BadgeTone {
  switch (status) {
    case "sent":
      return "success";
    case "scheduled":
      return "brand";
    case "sending":
      return "warning";
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}

function deliveryTone(status: MessageDeliveryStatus): BadgeTone {
  switch (status) {
    case "sent":
    case "ready":
      return "success";
    case "pending":
      return "warning";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Built-in templates Nyspero can send on any connected business number. */
function builtInTemplates(locale: Business["locale"]): WhatsappTemplate[] {
  const language = locale === "en" ? "en" : "es";
  return WHATSAPP_TEMPLATES.map((template) => ({
    name: template.name,
    language,
    status: "APPROVED",
    category: null,
    body: template.body[language],
    variables: whatsappVariableNames(template.body[language]),
    usable: true,
  }));
}

/** Settings → Messages: a three-step campaign wizard, its history and deliveries. */
export function MessagesTab({ business }: { business: Business }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? "es";
  const services = useServices(business.id);
  const campaigns = useMessageCampaigns(business.id);
  const preview = useMessagePreview(business.id);
  const whatsapp = useBusinessWhatsapp(business.id);
  const { create, cancel, optOut } = useMessageMutations(business.id);
  const confirm = useConfirm();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [step, setStep] = useState<Step>(1);
  const [reason, setReason] = useState<MessageReason>("special_service");
  const [name, setName] = useState("");
  const [reasonServiceId, setReasonServiceId] = useState("");
  const [message, setMessage] = useState(() => reasonDefaultMessage("special_service"));
  const [messageEdited, setMessageEdited] = useState(false);

  const [serviceId, setServiceId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("");
  const [manualSelection, setManualSelection] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [channel, setChannel] = useState<MessageChannel>("wa_me");
  const [templateKey, setTemplateKey] = useState("");
  const [scheduled, setScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const segment: MessageSegment = {
    ...(serviceId ? { serviceId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(status ? { status: status as AppointmentStatus } : {}),
  };
  const segmentKey = JSON.stringify(segment);
  const serviceNames = Object.fromEntries(
    (services.data ?? []).map((service) => [service.id, service.name]),
  );
  const selectedCampaign = campaigns.data?.find((item) => item.id === selectedId) ?? null;

  const templatesQuery = useBusinessWhatsappTemplates(business.id, whatsapp.connected);
  const availableTemplates = useMemo(() => {
    const approved = usableWhatsappTemplates(templatesQuery.data?.templates ?? []);
    const builtIn = builtInTemplates(business.locale).filter(
      (item) =>
        !approved.some(
          (existing) => existing.name === item.name && existing.language === item.language,
        ),
    );
    return [...approved, ...builtIn];
  }, [templatesQuery.data?.templates, business.locale]);
  const selectedTemplate =
    availableTemplates.find((item) => whatsappTemplateKey(item) === templateKey) ??
    availableTemplates[0] ??
    null;
  const connectedPhone = whatsapp.data?.connection?.phoneNumber ?? "";

  // Recipient counts follow the segment, with a short debounce while dates are typed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: segmentKey represents the segment.
  useEffect(() => {
    const timer = setTimeout(() => preview.mutate(segment), 300);
    return () => clearTimeout(timer);
  }, [segmentKey, business.id, preview.mutate]);

  // A fixed validation error stops being shown as soon as the form changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears the error on any input change.
  useEffect(() => {
    setLocalError(null);
  }, [
    step,
    name,
    reason,
    message,
    serviceId,
    from,
    to,
    status,
    manualSelection,
    selectedIds,
    channel,
    templateKey,
    scheduled,
    scheduledAt,
  ]);

  const recipients = preview.data?.recipients ?? [];
  const chosenRecipients = manualSelection
    ? recipients.filter((recipient) => selectedIds.includes(recipient.customerId))
    : recipients;
  const exampleRecipient = chosenRecipients[0] ?? recipients[0] ?? null;
  const reasonServiceName = services.data?.find((service) => service.id === reasonServiceId)?.name;
  const renderedSample = message.trim()
    ? renderMessage(
        message,
        messageValues(exampleRecipient, business.name, locale, business.timezone),
      )
    : "";
  const finalPreview =
    channel === "whatsapp" && selectedTemplate
      ? renderTemplateBody(
          selectedTemplate.body,
          exampleRecipient,
          business.name,
          locale,
          business.timezone,
        )
      : renderedSample;

  const changeReason = (next: MessageReason) => {
    setReason(next);
    if (!messageEdited) {
      setMessage(
        reasonDefaultMessage(next, next === "special_service" ? reasonServiceName : undefined),
      );
    }
  };

  const changeReasonService = (service: string) => {
    setReasonServiceId(service);
    setServiceId(service);
    const serviceName = services.data?.find((item) => item.id === service)?.name;
    if (!messageEdited && reason === "special_service") {
      setMessage(reasonDefaultMessage("special_service", serviceName));
    }
  };

  const restoreSuggested = () => {
    setMessage(
      reasonDefaultMessage(reason, reason === "special_service" ? reasonServiceName : undefined),
    );
    setMessageEdited(false);
  };

  const addVariable = (variable: MessageVariable) => {
    const field = textareaRef.current;
    const start = field?.selectionStart ?? message.length;
    const end = field?.selectionEnd ?? message.length;
    const result = insertVariable(message, variable, start, end);
    setMessage(result.text);
    setMessageEdited(true);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(result.caret, result.caret);
    });
  };

  const validateStep = (current: Step): string | null => {
    if (current === 1) {
      if (!name.trim()) return t("messages.nameRequired");
      if (!message.trim()) return t("messages.messageRequired");
      return null;
    }
    if (current === 2) {
      if (from && to && to < from) return t("messages.dateRangeInvalid");
      if (recipients.length === 0) return t("messages.previewRequired");
      if (manualSelection && chosenRecipients.length === 0) {
        return t("messages.manualSelectionRequired");
      }
      return null;
    }
    const sendAt = scheduled ? new Date(scheduledAt) : null;
    if (
      scheduled &&
      (!scheduledAt || !sendAt || Number.isNaN(sendAt.getTime()) || sendAt.getTime() <= Date.now())
    ) {
      return t("messages.scheduleInvalid");
    }
    if (channel === "whatsapp") {
      if (!whatsapp.connected) return t("messages.whatsappNotConnected");
      if (!connectedPhone) return t("messages.whatsappPhoneRequired");
      if (!selectedTemplate) return t("messages.whatsappTemplateRequired");
    }
    return null;
  };

  const goTo = (target: Step) => {
    if (target > step) {
      for (let current = step; current < target; current++) {
        const error = validateStep(current as Step);
        if (error) {
          setStep(current as Step);
          setLocalError(error);
          return;
        }
      }
    }
    setLocalError(null);
    setStep(target);
  };

  const openChats = () => {
    const footer = messageOptOutFooter(locale);
    const links = chosenRecipients
      .map((recipient) => {
        const text = `${renderMessage(
          message,
          messageValues(recipient, business.name, locale, business.timezone),
        )}\n\n${footer}`;
        return waMeLink(recipient.phone, text);
      })
      .filter((url): url is string => Boolean(url));
    if (links.length === 0) {
      toast.error(t("messages.noWaLinks"));
      return;
    }
    for (const url of links.slice(0, MAX_CHATS_OPENED)) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    if (links.length > MAX_CHATS_OPENED) {
      toast.error(t("messages.openChatsLimit", { count: MAX_CHATS_OPENED }));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    for (const current of STEPS) {
      const error = validateStep(current);
      if (error) {
        setStep(current);
        setLocalError(error);
        return;
      }
    }
    const sendAt = scheduled ? new Date(scheduledAt) : null;
    setLocalError(null);
    create.mutate(
      {
        name: name.trim(),
        channel,
        reason,
        ...(channel === "whatsapp" && selectedTemplate
          ? { templateName: selectedTemplate.name, language: selectedTemplate.language }
          : {}),
        ...(manualSelection ? { customerIds: chosenRecipients.map((r) => r.customerId) } : {}),
        segment: segmentForCreate(segment),
        message: message.trim(),
        scheduledAt: sendAt ? sendAt.toISOString() : null,
      },
      {
        onSuccess: (data) => {
          toast.success(t("messages.created"));
          setName("");
          setMessage(reasonDefaultMessage(reason));
          setMessageEdited(false);
          setManualSelection(false);
          setSelectedIds([]);
          setScheduled(false);
          setScheduledAt("");
          setStep(1);
          setSelectedId(data.campaign?.id ?? null);
        },
        onError: (error) => {
          setLocalError(errorMessage(t, error));
          toast.error(errorMessage(t, error));
        },
      },
    );
  };

  const cancelCampaign = async (campaign: MessageCampaign) => {
    const ok = await confirm({
      title: t("messages.cancelTitle", { name: campaign.name }),
      description: t("messages.cancelBody"),
      confirmLabel: t("messages.cancelCampaign"),
      tone: "danger",
    });
    if (!ok) return;
    cancel.mutate(campaign.id, {
      onSuccess: () => toast.success(t("messages.cancelled")),
      onError: (error) => toast.error(errorMessage(t, error)),
    });
  };

  const copyDelivery = async (delivery: MessageDelivery) => {
    if (await copyText(delivery.renderedText)) {
      setCopiedId(delivery.id);
      setTimeout(() => setCopiedId((current) => (current === delivery.id ? null : current)), 2000);
    } else {
      toast.error(t("messages.clipboardHint"));
    }
  };

  const campaignColumns: Column<MessageCampaign>[] = [
    {
      key: "campaign",
      header: t("messages.colCampaign"),
      cell: (campaign) => (
        <div className="min-w-0 max-w-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-zinc-900">{campaign.name}</span>
            <Badge tone={campaign.channel === "wa_me" ? "brand" : "success"}>
              {t(`messages.channels.${campaign.channel}`)}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[13px] text-zinc-500">
            {formatSegmentSummary(campaign.segment ?? {}, serviceNames, t)}
          </p>
          {(campaign.templateName || campaign.reason) && (
            <p className="mt-0.5 truncate text-[12px] text-zinc-500">
              {campaign.templateName ??
                (campaign.reason && campaign.reason in REASON_TITLE_KEYS
                  ? t(REASON_TITLE_KEYS[campaign.reason as MessageReason])
                  : campaign.name)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: t("messages.colStatus"),
      cell: (campaign) => (
        <Badge tone={campaignTone(campaign.status)}>
          {t(`messages.campaignStatuses.${campaign.status}`)}
        </Badge>
      ),
    },
    {
      key: "date",
      header: t("messages.colDate"),
      className: "hidden md:table-cell whitespace-nowrap",
      cell: (campaign) => (
        <span className="text-[13px] text-zinc-600">
          {formatMessageDate(campaign.scheduledAt ?? campaign.createdAt, locale)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (campaign) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant={selectedId === campaign.id ? "primary" : "secondary"}
            className="min-h-11"
            onClick={() => setSelectedId(campaign.id)}
          >
            {t("messages.viewDeliveries")}
          </Button>
          {(campaign.status === "draft" ||
            campaign.status === "scheduled" ||
            campaign.status === "sending") && (
            <Button
              variant="ghost"
              className="min-h-11 text-red-600 hover:bg-red-50 hover:text-red-700"
              loading={cancel.isPending}
              onClick={() => cancelCampaign(campaign)}
            >
              {t("messages.cancelCampaign")}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const deliveryColumns: Column<MessageDelivery>[] = [
    {
      key: "recipient",
      header: t("messages.colRecipient"),
      cell: (delivery) => (
        <div className="min-w-0 max-w-xs">
          <p className="truncate font-medium text-zinc-900">
            {delivery.customerName || delivery.recipient}
          </p>
          {delivery.customerName && (
            <p className="truncate text-[13px] text-zinc-500">{delivery.recipient}</p>
          )}
          {delivery.error && (
            <p className="mt-0.5 text-[12px] break-words text-red-600">
              {t("messages.deliveryError", { error: delivery.error })}
            </p>
          )}
          {delivery.messageId && (
            <p className="mt-0.5 text-[11px] break-all font-mono text-zinc-500 md:hidden">
              {t("messages.colMessageId")}: {delivery.messageId}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: t("messages.colDeliveryStatus"),
      cell: (delivery) => (
        <Badge tone={deliveryTone(delivery.status)}>
          {t(`messages.deliveryStatuses.${delivery.status}`)}
        </Badge>
      ),
    },
    {
      key: "messageId",
      header: t("messages.colMessageId"),
      className: "hidden md:table-cell",
      cell: (delivery) => (
        <span className="block max-w-[180px] truncate font-mono text-[12px] text-zinc-600">
          {delivery.messageId || "—"}
        </span>
      ),
    },
    {
      key: "message",
      header: t("messages.colMessage"),
      className: "hidden lg:table-cell",
      cell: (delivery) => (
        <p className="max-w-md line-clamp-3 text-[13px] whitespace-pre-wrap break-words text-zinc-600">
          {delivery.renderedText}
        </p>
      ),
    },
    {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (delivery) => {
        const waUrl =
          selectedCampaign?.channel === "wa_me" ? safeWhatsappUrl(delivery.waMeUrl) : null;
        return (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonClass({ variant: "secondary", className: "min-h-11" })}
              >
                {t("messages.openWhatsapp")}
                <ArrowUpRight className="size-4" aria-hidden />
              </a>
            )}
            <Button variant="secondary" className="min-h-11" onClick={() => copyDelivery(delivery)}>
              {copiedId === delivery.id ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
              {copiedId === delivery.id ? t("common.copied") : t("common.copy")}
            </Button>
            {delivery.customerId && (
              <Button
                variant="ghost"
                className="min-h-11 text-red-600 hover:bg-red-50 hover:text-red-700"
                loading={optOut.isPending}
                onClick={() =>
                  optOut.mutate(
                    { customerId: delivery.customerId, optOut: true },
                    {
                      onSuccess: () => toast.success(t("messages.optOutDone")),
                      onError: (error) => toast.error(errorMessage(t, error)),
                    },
                  )
                }
              >
                {t("messages.optOut")}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[15px] font-semibold text-zinc-900">{t("messages.title")}</h2>
        <p className="mt-1 max-w-2xl text-sm text-zinc-500">{t("messages.subtitle")}</p>
      </div>

      <SettingsCard title={t("messages.newTitle")} description={t("messages.newHint")}>
        <ol className="grid gap-2 sm:grid-cols-3" aria-label={t("messages.steps.wizard")}>
          {STEPS.map((item) => {
            return (
              <li key={item}>
                <button
                  type="button"
                  aria-current={step === item ? "step" : undefined}
                  onClick={() => goTo(item)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                    step === item
                      ? "border-brand-500 bg-brand-50/60 text-zinc-900 ring-1 ring-brand-500"
                      : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                      step === item ? "bg-brand-600 text-on-brand" : "bg-zinc-100 text-zinc-500",
                    )}
                  >
                    {item}
                  </span>
                  <span className="min-w-0 text-[13px] font-medium">
                    {t(STEP_TITLE_KEYS[item - 1] ?? "messages.steps.announceTitle")}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <form onSubmit={submit} noValidate className="space-y-5 border-t border-zinc-100 pt-5">
          <p className="text-[13px] text-zinc-500">
            {t("messages.steps.progress", { current: step, total: STEPS.length })}
          </p>
          {(localError || create.isError) && (
            <Alert>{localError ?? errorMessage(t, create.error)}</Alert>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div>
                <p className="text-sm font-medium text-zinc-800">{t("messages.reason.title")}</p>
                <p className="mt-0.5 text-[13px] text-zinc-500">{t("messages.reason.hint")}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {MESSAGE_REASONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={reason === option}
                      onClick={() => changeReason(option)}
                      className={cn(
                        "min-h-11 rounded-lg border p-3.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                        reason === option
                          ? "border-brand-500 bg-brand-50/60 ring-1 ring-brand-500"
                          : "border-zinc-200 bg-white hover:border-zinc-300",
                      )}
                    >
                      <span className="block text-sm font-medium text-zinc-900">
                        {t(REASON_TITLE_KEYS[option])}
                      </span>
                      <span className="mt-1 block text-[13px] leading-snug text-zinc-500">
                        {t(REASON_HINT_KEYS[option])}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("messages.name")}>
                  {(props) => (
                    <Input
                      {...props}
                      className="h-11"
                      placeholder={t("messages.namePlaceholder")}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  )}
                </Field>
                {reason === "special_service" && (
                  <Field
                    label={t("messages.reason.serviceLabel")}
                    hint={t("messages.reason.serviceHint")}
                  >
                    {(props) => (
                      <Select
                        {...props}
                        className="[&_select]:h-11"
                        value={reasonServiceId}
                        onChange={(event) => changeReasonService(event.target.value)}
                      >
                        <option value="">{t("messages.reason.anyService")}</option>
                        {(services.data ?? []).map((service) => (
                          <option key={service.id} value={service.id}>
                            {service.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </div>

              <div className="space-y-3 border-t border-zinc-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-zinc-800">
                      {t("messages.variablesTitle")}
                    </p>
                    <p className="mt-0.5 text-[13px] text-zinc-500">
                      {t("messages.variablesHint")}
                    </p>
                  </div>
                  {messageEdited && (
                    <Button variant="secondary" className="min-h-11" onClick={restoreSuggested}>
                      {t("messages.reason.restoreSuggested")}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {MESSAGE_VARIABLES.map((variable) => (
                    <button
                      key={variable}
                      type="button"
                      onClick={() => addVariable(variable)}
                      className="min-h-11 rounded-md border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-700 transition-colors hover:border-brand-400 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                    >
                      {t(`messages.variables.${variable}`)} {"{{"}
                      {variable}
                      {"}}"}
                    </button>
                  ))}
                </div>
                <Field
                  label={t("messages.message")}
                  hint={t("messages.messageHint")}
                  error={localError === t("messages.messageRequired") ? localError : undefined}
                >
                  {(props) => (
                    <Textarea
                      {...props}
                      ref={textareaRef}
                      rows={5}
                      className="min-h-36"
                      placeholder={t("messages.messagePlaceholder")}
                      value={message}
                      onChange={(event) => {
                        setMessage(event.target.value);
                        setMessageEdited(true);
                      }}
                    />
                  )}
                </Field>
                {RenderedPreview(exampleRecipient, renderedSample, t("messages.renderPreview"))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-medium text-zinc-800">{t("messages.segmentTitle")}</p>
                <p className="mt-0.5 text-[13px] text-zinc-500">{t("messages.segmentHint")}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label={t("messages.service")}>
                  {(props) => (
                    <Select
                      {...props}
                      value={serviceId}
                      onChange={(event) => setServiceId(event.target.value)}
                      className="[&_select]:h-11"
                    >
                      <option value="">{t("messages.allServices")}</option>
                      {(services.data ?? []).map((service) => (
                        <option key={service.id} value={service.id}>
                          {service.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t("messages.status")}>
                  {(props) => (
                    <Select
                      {...props}
                      value={status}
                      onChange={(event) => setStatus(event.target.value)}
                      className="[&_select]:h-11"
                    >
                      <option value="">{t("messages.allStatuses")}</option>
                      {APPOINTMENT_STATUSES.map((option) => (
                        <option key={option} value={option}>
                          {t(`messages.statuses.${option}`)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t("messages.from")}>
                  {(props) => (
                    <Input
                      {...props}
                      type="date"
                      className="h-11"
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                    />
                  )}
                </Field>
                <Field label={t("messages.to")}>
                  {(props) => (
                    <Input
                      {...props}
                      type="date"
                      className="h-11"
                      value={to}
                      min={from || undefined}
                      onChange={(event) => setTo(event.target.value)}
                    />
                  )}
                </Field>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-medium text-zinc-800">
                    {preview.isPending
                      ? t("messages.previewing")
                      : t("messages.reachCount", {
                          count: manualSelection
                            ? chosenRecipients.length
                            : (preview.data?.total ?? recipients.length),
                          total: recipients.length,
                        })}
                  </p>
                  <Button
                    variant="secondary"
                    className="min-h-11"
                    loading={preview.isPending}
                    onClick={() => preview.mutate(segment)}
                  >
                    {t("messages.preview")}
                  </Button>
                </div>
                {preview.isError && (
                  <div className="mt-3">
                    <Alert>{t("messages.previewError")}</Alert>
                  </div>
                )}
                {!preview.isPending && !preview.isError && recipients.length === 0 && (
                  <p className="mt-3 text-[13px] text-zinc-500">{t("messages.previewEmpty")}</p>
                )}

                {recipients.length > 0 && (
                  <div className="mt-4 space-y-3">
                    <button
                      type="button"
                      aria-pressed={manualSelection}
                      onClick={() => {
                        setManualSelection((current) => !current);
                        if (manualSelection) setSelectedIds([]);
                      }}
                      className={cn(
                        "flex min-h-11 items-center gap-2.5 rounded-md border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                        manualSelection
                          ? "border-brand-500 bg-brand-50/60 text-brand-700"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-5 shrink-0 place-items-center rounded border",
                          manualSelection
                            ? "border-brand-600 bg-brand-600 text-white"
                            : "border-zinc-300",
                        )}
                      >
                        {manualSelection && <Check className="size-3.5" aria-hidden />}
                      </span>
                      {t("messages.manualSelection")}
                    </button>

                    {manualSelection && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          className="min-h-11"
                          onClick={() => setSelectedIds(recipients.map((r) => r.customerId))}
                        >
                          {t("messages.selectAll")}
                        </Button>
                        <Button
                          variant="secondary"
                          className="min-h-11"
                          onClick={() => setSelectedIds([])}
                        >
                          {t("messages.selectNone")}
                        </Button>
                      </div>
                    )}

                    <ul className="max-h-80 divide-y divide-zinc-200/80 overflow-y-auto rounded-lg border border-zinc-200 bg-white">
                      {recipients.map((recipient: MessageRecipient) => {
                        const checked = selectedIds.includes(recipient.customerId);
                        const details = (
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                              <p className="min-w-0 text-sm font-medium break-words text-zinc-900">
                                {[recipient.name, recipient.lastName].filter(Boolean).join(" ")}
                              </p>
                              <p className="min-w-0 text-[13px] break-all text-zinc-500">
                                {recipient.phone || recipient.email || ""}
                              </p>
                            </div>
                            {recipient.lastAppointment ? (
                              <p className="mt-0.5 text-[12px] break-words text-zinc-500">
                                {t("messages.lastAppointment")}:{" "}
                                {recipient.lastAppointment.serviceName}
                                {" · "}
                                {formatMessageDate(recipient.lastAppointment.startsAt, locale)}
                                {" · "}
                                {recipient.lastAppointment.code}
                              </p>
                            ) : (
                              <p className="mt-0.5 text-[12px] text-zinc-500">
                                {t("messages.noLastAppointment")}
                              </p>
                            )}
                          </div>
                        );
                        return (
                          <li key={recipient.customerId}>
                            {manualSelection ? (
                              <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5">
                                <input
                                  type="checkbox"
                                  className="mt-1 size-5 shrink-0 accent-brand-600"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedIds((current) =>
                                      checked
                                        ? current.filter((id) => id !== recipient.customerId)
                                        : [...current, recipient.customerId],
                                    )
                                  }
                                />
                                {details}
                              </label>
                            ) : (
                              <div className="flex min-h-11 items-start gap-3 px-3 py-2.5">
                                {details}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {recipients.length > PREVIEW_LIMIT && (
                      <p className="text-[13px] text-zinc-500">
                        {t("messages.previewMore", { count: recipients.length - PREVIEW_LIMIT })}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="space-y-3">
                <p className="text-sm font-medium text-zinc-800">{t("messages.channel")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {CHANNELS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={channel === option}
                      onClick={() => setChannel(option)}
                      className={cn(
                        "min-h-11 rounded-lg border px-4 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                        channel === option
                          ? "border-brand-500 bg-brand-50/60 ring-1 ring-brand-500"
                          : "border-zinc-200 bg-white hover:border-zinc-300",
                      )}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-800">
                          {t(`messages.channels.${option}`)}
                        </span>
                        {option === "whatsapp" && (
                          <Badge tone={whatsapp.connected ? "success" : "neutral"}>
                            {t(whatsapp.connected ? "whatsapp.active" : "whatsapp.inactive")}
                          </Badge>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[13px] text-zinc-500">
                        {t(`messages.channelHints.${option}`)}
                      </span>
                    </button>
                  ))}
                </div>

                {channel === "whatsapp" && !whatsapp.connected && (
                  <Alert tone="info">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>{t("messages.whatsappNotConnected")}</span>
                      <Link
                        to="?tab=integrations"
                        className={buttonClass({ variant: "secondary", className: "min-h-11" })}
                      >
                        <ExternalLink className="size-4" aria-hidden />
                        {t("messages.goToIntegrations")}
                      </Link>
                    </div>
                  </Alert>
                )}

                {channel === "whatsapp" && whatsapp.connected && (
                  <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/60 p-4">
                    {connectedPhone && (
                      <p className="text-[13px] text-zinc-600">
                        {t("messages.whatsappConnectedNumber", { number: connectedPhone })}
                      </p>
                    )}
                    {!connectedPhone && <Alert>{t("messages.whatsappPhoneRequired")}</Alert>}
                    {availableTemplates.length > 0 ? (
                      <Field
                        label={t("messages.whatsappTemplate")}
                        hint={t("messages.whatsappTemplateHint")}
                      >
                        {(props) => (
                          <Select
                            {...props}
                            className="[&_select]:h-11"
                            value={selectedTemplate ? whatsappTemplateKey(selectedTemplate) : ""}
                            onChange={(event) => setTemplateKey(event.target.value)}
                          >
                            {availableTemplates.map((template) => (
                              <option
                                key={whatsappTemplateKey(template)}
                                value={whatsappTemplateKey(template)}
                              >
                                {template.name} ({template.language})
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ) : (
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-[13px] text-zinc-600">
                          {templatesQuery.isPending
                            ? t("common.loading")
                            : t("messages.whatsappNoTemplates")}
                        </p>
                        <Link
                          to="?tab=integrations"
                          className={buttonClass({ variant: "secondary", className: "min-h-11" })}
                        >
                          <ExternalLink className="size-4" aria-hidden />
                          {t("messages.goToIntegrations")}
                        </Link>
                      </div>
                    )}
                    <p className="text-[12px] text-zinc-500">{t("messages.whatsappMessageNote")}</p>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-4">
                <p className="text-[12px] font-medium text-zinc-500">
                  {t("messages.finalPreview")}
                </p>
                <p className="mt-1.5 text-[13px] whitespace-pre-wrap break-words text-zinc-700">
                  {finalPreview || t("messages.renderPreviewEmpty")}
                </p>
                <p className="mt-2 text-[12px] text-zinc-500">
                  {t("messages.reachCount", {
                    count: chosenRecipients.length,
                    total: recipients.length,
                  })}
                </p>
              </div>

              <div className="space-y-3 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  aria-pressed={scheduled}
                  onClick={() => setScheduled((current) => !current)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2.5 rounded-md border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                    scheduled
                      ? "border-brand-500 bg-brand-50/60 text-brand-700"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-5 shrink-0 place-items-center rounded border",
                      scheduled ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300",
                    )}
                  >
                    {scheduled && <Check className="size-3.5" aria-hidden />}
                  </span>
                  {t("messages.scheduleToggle")}
                </button>
                {scheduled ? (
                  <Field
                    label={t("messages.scheduledAt")}
                    error={localError === t("messages.scheduleInvalid") ? localError : undefined}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="datetime-local"
                        className="h-11"
                        value={scheduledAt}
                        onChange={(event) => setScheduledAt(event.target.value)}
                      />
                    )}
                  </Field>
                ) : (
                  <p className="text-[13px] text-zinc-500">{t("messages.scheduleHint")}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 pt-4">
                {channel === "wa_me" && chosenRecipients.length > 0 && (
                  <Button variant="secondary" className="min-h-11" onClick={openChats}>
                    <ExternalLink className="size-4" aria-hidden />
                    {t("messages.openChats")}
                  </Button>
                )}
                <Button
                  type="submit"
                  className="min-h-11"
                  loading={create.isPending}
                  disabled={channel === "whatsapp" && !whatsapp.connected}
                >
                  <Send className="size-4" aria-hidden />
                  {scheduled ? t("messages.createScheduled") : t("messages.create")}
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-4">
            <Button
              variant="secondary"
              className="min-h-11"
              disabled={step === 1}
              onClick={() => goTo((step - 1) as Step)}
            >
              <ArrowLeft className="size-4" aria-hidden />
              {t("messages.steps.previous")}
            </Button>
            {step < 3 && (
              <Button className="min-h-11" onClick={() => goTo((step + 1) as Step)}>
                {t("messages.steps.next")}
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            )}
          </div>
        </form>
      </SettingsCard>

      <SettingsCard title={t("messages.historyTitle")} description={t("messages.historyHint")}>
        {campaigns.isPending ? (
          <p className="text-sm text-zinc-500">{t("common.loading")}</p>
        ) : campaigns.isError ? (
          <Alert>{errorMessage(t, campaigns.error)}</Alert>
        ) : campaigns.data.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText className="size-5" aria-hidden />}
            title={t("messages.emptyTitle")}
            body={t("messages.emptyBody")}
          />
        ) : (
          <DataTable
            columns={campaignColumns}
            rows={campaigns.data}
            rowKey={(campaign) => campaign.id}
            empty={t("messages.emptyTitle")}
          />
        )}
      </SettingsCard>

      {selectedCampaign && (
        <SettingsCard
          title={t("messages.deliveriesTitle", { name: selectedCampaign.name })}
          description={t("messages.deliveriesHint")}
        >
          <DeliveriesTable
            businessId={business.id}
            campaignId={selectedCampaign.id}
            columns={deliveryColumns}
          />
        </SettingsCard>
      )}
    </div>
  );
}

/** Preview of the message as it reads for one example recipient. */
function RenderedPreview(
  recipient: MessageRecipient | null,
  renderedSample: string,
  label: string,
) {
  if (!recipient || !renderedSample) return null;
  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5">
      <p className="text-[12px] font-medium text-zinc-500">{label}</p>
      <p className="mt-1.5 text-[13px] whitespace-pre-wrap break-words text-zinc-700">
        {renderedSample}
      </p>
    </div>
  );
}

/** Deliveries for the chosen campaign, fetched only while that card is open. */
function DeliveriesTable({
  businessId,
  campaignId,
  columns,
}: {
  businessId: string;
  campaignId: string;
  columns: Column<MessageDelivery>[];
}) {
  const { t } = useTranslation();
  const deliveries = useMessageDeliveries(businessId, campaignId);
  if (deliveries.isPending) {
    return <p className="text-sm text-zinc-500">{t("common.loading")}</p>;
  }
  if (deliveries.isError) {
    return <Alert>{errorMessage(t, deliveries.error)}</Alert>;
  }
  if (deliveries.data.length === 0) {
    return <p className="text-sm text-zinc-500">{t("messages.deliveriesEmpty")}</p>;
  }
  return (
    <DataTable
      columns={columns}
      rows={deliveries.data}
      rowKey={(delivery) => delivery.id}
      empty={t("messages.deliveriesEmpty")}
    />
  );
}
