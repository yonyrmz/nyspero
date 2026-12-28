import { ArrowUpRight, Check, Copy, MessageSquareText, Send } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
  MessageRecipient,
  MessageSegment,
} from "../../lib/api.ts";
import { useServices } from "../../lib/catalog.ts";
import { cn } from "../../lib/cn.ts";
import { errorMessage } from "../../lib/forms.ts";
import {
  formatMessageDate,
  formatSegmentSummary,
  insertVariable,
  MESSAGE_VARIABLES,
  type MessageVariable,
  messageValues,
  renderMessage,
  safeWhatsappUrl,
  useMessageCampaigns,
  useMessageDeliveries,
  useMessageMutations,
  useMessagePreview,
} from "../../lib/messages.ts";

const CHANNELS: MessageChannel[] = ["email", "wa_me"];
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

/** Settings → Messages: campaigns for customers with appointments, and their deliveries. */
export function MessagesTab({ business }: { business: Business }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? "es";
  const services = useServices(business.id);
  const campaigns = useMessageCampaigns(business.id);
  const preview = useMessagePreview(business.id);
  const { create, cancel, optOut } = useMessageMutations(business.id);
  const confirm = useConfirm();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState<MessageChannel>("wa_me");
  const [message, setMessage] = useState("");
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
  const hasSegment = Boolean(serviceId || from || to || status);
  const serviceNames = Object.fromEntries(
    (services.data ?? []).map((service) => [service.id, service.name]),
  );
  const selectedCampaign = campaigns.data?.find((item) => item.id === selectedId) ?? null;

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
  }, [name, serviceId, from, to, status, channel, message, scheduled, scheduledAt]);

  const recipients = preview.data?.recipients ?? [];
  const firstRecipient = recipients[0] ?? null;
  const renderedSample = message.trim()
    ? renderMessage(message, messageValues(firstRecipient, business.name, locale))
    : "";

  const addVariable = (variable: MessageVariable) => {
    const field = textareaRef.current;
    const start = field?.selectionStart ?? message.length;
    const end = field?.selectionEnd ?? message.length;
    const result = insertVariable(message, variable, start, end);
    setMessage(result.text);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(result.caret, result.caret);
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const sendAt = scheduled ? new Date(scheduledAt) : null;
    if (!name.trim()) return setLocalError(t("messages.nameRequired"));
    if (!hasSegment) return setLocalError(t("messages.segmentRequired"));
    if (from && to && to < from) return setLocalError(t("messages.dateRangeInvalid"));
    if (!message.trim()) return setLocalError(t("messages.messageRequired"));
    if (
      scheduled &&
      (!scheduledAt || !sendAt || Number.isNaN(sendAt.getTime()) || sendAt.getTime() <= Date.now())
    ) {
      return setLocalError(t("messages.scheduleInvalid"));
    }
    if (recipients.length === 0) return setLocalError(t("messages.previewRequired"));
    setLocalError(null);
    create.mutate(
      {
        name: name.trim(),
        channel,
        segment,
        message: message.trim(),
        scheduledAt: sendAt ? sendAt.toISOString() : null,
      },
      {
        onSuccess: (data) => {
          toast.success(t("messages.created"));
          setName("");
          setMessage("");
          setScheduled(false);
          setScheduledAt("");
          setSelectedId(data.campaign?.id ?? null);
        },
        onError: (error) => toast.error(errorMessage(t, error)),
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
            <Badge tone={campaign.channel === "wa_me" ? "brand" : "neutral"}>
              {t(`messages.channels.${campaign.channel}`)}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[13px] text-zinc-500">
            {formatSegmentSummary(campaign.segment ?? {}, serviceNames, t)}
          </p>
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
        <form onSubmit={submit} noValidate className="space-y-5">
          {(localError || create.isError) && (
            <Alert>{localError ?? errorMessage(t, create.error)}</Alert>
          )}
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

          <div className="space-y-3 border-t border-zinc-100 pt-4">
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
                    : t("messages.previewCount", {
                        count: preview.data?.total ?? recipients.length,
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
                <ul className="mt-3 divide-y divide-zinc-200/80">
                  {recipients.slice(0, PREVIEW_LIMIT).map((recipient: MessageRecipient) => (
                    <li key={recipient.customerId} className="py-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <p className="min-w-0 text-sm font-medium break-words text-zinc-900">
                          {[recipient.name, recipient.lastName].filter(Boolean).join(" ")}
                        </p>
                        <p className="min-w-0 text-[13px] break-all text-zinc-500">
                          {recipient.email || recipient.phone || ""}
                        </p>
                      </div>
                      {recipient.lastAppointment ? (
                        <p className="mt-0.5 text-[12px] break-words text-zinc-500">
                          {t("messages.lastAppointment")}: {recipient.lastAppointment.serviceName}
                          {" · "}
                          {recipient.lastAppointment.date}
                          {recipient.lastAppointment.time
                            ? ` ${recipient.lastAppointment.time}`
                            : ""}
                          {" · "}
                          {recipient.lastAppointment.code}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[12px] text-zinc-500">
                          {t("messages.noLastAppointment")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {recipients.length > PREVIEW_LIMIT && (
                <p className="mt-2 text-[13px] text-zinc-500">
                  {t("messages.previewMore", { count: recipients.length - PREVIEW_LIMIT })}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3 border-t border-zinc-100 pt-4">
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
                  <span className="block text-sm font-medium text-zinc-800">
                    {t(`messages.channels.${option}`)}
                  </span>
                  <span className="mt-0.5 block text-[13px] text-zinc-500">
                    {t(`messages.channelHints.${option}`)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-t border-zinc-100 pt-4">
            <div>
              <p className="text-sm font-medium text-zinc-800">{t("messages.variablesTitle")}</p>
              <p className="mt-0.5 text-[13px] text-zinc-500">{t("messages.variablesHint")}</p>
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
              error={localError && !message.trim() ? localError : undefined}
            >
              {(props) => (
                <Textarea
                  {...props}
                  ref={textareaRef}
                  rows={5}
                  className="min-h-36"
                  placeholder={t("messages.messagePlaceholder")}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                />
              )}
            </Field>
            {firstRecipient && renderedSample && (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5">
                <p className="text-[12px] font-medium text-zinc-500">
                  {t("messages.renderPreview")}
                </p>
                <p className="mt-1.5 text-[13px] whitespace-pre-wrap break-words text-zinc-700">
                  {renderedSample}
                </p>
              </div>
            )}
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
            <Button type="submit" className="min-h-11" loading={create.isPending}>
              <Send className="size-4" aria-hidden />
              {t("messages.create")}
            </Button>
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
