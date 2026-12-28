import {
  formatPrice,
  fromMinorUnits,
  SERVICE_MODES,
  SERVICE_PAYMENT_MODES,
  type ServiceInput,
  type ServiceMode,
  type ServicePaymentMode,
  servicePaymentProblem,
  serviceSchema,
  toMinorUnits,
} from "@nyspero/core";
import { Pencil, Plus, Scissors } from "lucide-react";
import { type FormEvent, type InputHTMLAttributes, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checklist } from "../../components/checklist.tsx";
import { useConfirm } from "../../components/confirm.tsx";
import { EmptyState, Modal, PageHeader, Switch } from "../../components/controls.tsx";
import { type Column, DataTable } from "../../components/data-table.tsx";
import { toast } from "../../components/toast.tsx";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Select,
  Spinner,
  Textarea,
} from "../../components/ui.tsx";
import type { Service } from "../../lib/api.ts";
import { useCalendar } from "../../lib/calendar.ts";
import { useLocations, useServiceMutations, useServices } from "../../lib/catalog.ts";
import { cn } from "../../lib/cn.ts";
import { currencySymbol, formatDuration } from "../../lib/format.ts";
import { errorMessage, type FieldErrors, fieldMessage, validate } from "../../lib/forms.ts";
import { usePayments } from "../../lib/payments.ts";
import { useBusinessContext } from "./business.tsx";

/** ISO weekdays: 1 = Monday .. 7 = Sunday; no selection means every day. */
const WEEKDAYS = [
  { iso: 1, key: "mon" },
  { iso: 2, key: "tue" },
  { iso: 3, key: "wed" },
  { iso: 4, key: "thu" },
  { iso: 5, key: "fri" },
  { iso: 6, key: "sat" },
  { iso: 7, key: "sun" },
] as const;
const MAX_LEAD_HOURS = 168;

/** Minutes a service can keep free before or after it. */
const MARGINS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
const marginOptions = (current: number) =>
  MARGINS.includes(current) ? MARGINS : [...MARGINS, current].sort((a, b) => a - b);

/** A price in the business's currency. */
function MoneyInput({
  currency,
  ...props
}: { currency: string } & InputHTMLAttributes<HTMLInputElement>) {
  const { i18n } = useTranslation();
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-zinc-400">
        {currencySymbol(currency, i18n.resolvedLanguage ?? "es")}
      </span>
      <Input {...props} inputMode="decimal" placeholder="0" className="pr-12 pl-8 tabular-nums" />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-zinc-400">
        {currency}
      </span>
    </div>
  );
}

export function ServicesPage() {
  const { t } = useTranslation();
  const { business } = useBusinessContext();
  const services = useServices(business.id);
  const [editing, setEditing] = useState<Service | "new" | null>(null);

  const newButton = (
    <Button data-tour="services-new" onClick={() => setEditing("new")}>
      <Plus className="size-4" aria-hidden />
      {t("services.new")}
    </Button>
  );

  const columns: Column<Service>[] = [
    {
      key: "name",
      header: t("services.colService"),
      cell: (service) => (
        <div className="min-w-0 max-w-md">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium text-zinc-900">{service.name}</span>
            {service.mode === "online" && <Badge tone="brand">{t("services.modes.online")}</Badge>}
            {!service.listed && <Badge>{t("services.onlyLinks")}</Badge>}
          </div>
          {(service.category || service.description) && (
            <div className="truncate text-[13px] text-zinc-500">
              {service.category && (
                <span className="font-medium text-zinc-600">{service.category}</span>
              )}
              {service.category && service.description && " · "}
              {service.description}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "duration",
      header: t("services.colDuration"),
      className: "hidden sm:table-cell whitespace-nowrap",
      phone: true,
      cell: (service) => (
        <span className="text-zinc-600">{formatDuration(service.durationMin)}</span>
      ),
    },
    {
      key: "price",
      header: t("services.colPrice"),
      className: "whitespace-nowrap",
      cell: (service) =>
        service.priceAmount === null ? (
          <span className="text-zinc-500">{t("services.priceOnRequest")}</span>
        ) : (
          <span className="font-medium text-zinc-900 tabular-nums">
            {formatPrice(service.priceAmount, business.currency)}
          </span>
        ),
    },
    {
      key: "status",
      header: t("services.colStatus"),
      className: "hidden md:table-cell",
      cell: (service) =>
        service.active ? (
          <Badge tone="success">{t("services.visible")}</Badge>
        ) : (
          <Badge>{t("services.hidden")}</Badge>
        ),
    },
    {
      key: "actions",
      header: "",
      className: "w-12 text-right",
      cell: () => (
        <span className="inline-grid size-8 place-items-center rounded-md text-zinc-400">
          <Pencil className="size-4" aria-hidden />
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={t("services.title")}
        subtitle={t("services.subtitle")}
        actions={newButton}
      />
      {services.isPending ? (
        <Spinner />
      ) : services.isError ? (
        <Alert>{errorMessage(t, services.error)}</Alert>
      ) : services.data.length === 0 ? (
        <EmptyState
          icon={<Scissors className="size-5" aria-hidden />}
          title={t("services.emptyTitle")}
          body={t("services.emptyBody")}
          action={newButton}
        />
      ) : (
        <DataTable
          columns={columns}
          rows={services.data}
          rowKey={(service) => service.id}
          onRowClick={setEditing}
          searchPlaceholder={t("services.search")}
          matches={(service, query) => service.name.toLowerCase().includes(query)}
          empty={t("services.emptyTitle")}
        />
      )}
      {editing && (
        <ServiceForm
          service={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

const DURATIONS = [10, 15, 20, 30, 40, 45, 60, 75, 90, 120, 150, 180, 240];

function ServiceForm({ service, onClose }: { service: Service | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { business } = useBusinessContext();
  const { save, remove } = useServiceMutations(business.id);
  const locations = useLocations(business.id).data ?? [];
  // The groups already in use, suggested so the same one is written the same way.
  const categories = [
    ...new Set(
      (useServices(business.id).data ?? []).flatMap((item) =>
        item.category ? [item.category] : [],
      ),
    ),
  ].sort((a, b) => a.localeCompare(b, i18n.language));
  const confirm = useConfirm();
  const [name, setName] = useState(service?.name ?? "");
  const [category, setCategory] = useState(service?.category ?? "");
  // New services are offered everywhere to begin with.
  const [locationIds, setLocationIds] = useState<string[]>(
    service?.locationIds ?? locations.map((location) => location.id),
  );
  const [description, setDescription] = useState(service?.description ?? "");
  const [durationMin, setDurationMin] = useState(service?.durationMin ?? 30);
  const [price, setPrice] = useState(
    service?.priceAmount != null
      ? String(fromMinorUnits(service.priceAmount, business.currency))
      : "",
  );
  const [active, setActive] = useState(service?.active ?? true);
  const [mode, setMode] = useState<ServiceMode>(service?.mode ?? "in_person");
  const [bufferBeforeMin, setBufferBefore] = useState(service?.bufferBeforeMin ?? 0);
  const [bufferAfterMin, setBufferAfter] = useState(service?.bufferAfterMin ?? 0);
  const [listed, setListed] = useState(service?.listed ?? true);
  const [availableWeekdays, setAvailableWeekdays] = useState<number[]>(
    service?.availableWeekdays ?? [],
  );
  const [minLeadHours, setMinLeadHours] = useState(
    service?.minLeadHours != null ? String(service.minLeadHours) : "",
  );
  // Online services need calendars that can make the call: offered where the install has them.
  const canMeet = useCalendar().data?.available === true || service?.mode === "online";
  const payments = usePayments(business.id);
  const [paymentMode, setPaymentMode] = useState<ServicePaymentMode>(
    service?.paymentMode ?? "none",
  );
  const [deposit, setDeposit] = useState(
    service?.depositAmount != null
      ? String(fromMinorUnits(service.depositAmount, business.currency))
      : "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const leadNumber = minLeadHours.trim() === "" ? null : Number(minLeadHours);
  const leadInvalid =
    leadNumber !== null &&
    (!Number.isInteger(leadNumber) || leadNumber < 0 || leadNumber > MAX_LEAD_HOURS);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const amount = Number(price.replace(",", "."));
    const depositNumber = Number(deposit.replace(",", "."));
    const depositAmount =
      paymentMode === "deposit" && deposit.trim() !== "" && !Number.isNaN(depositNumber)
        ? toMinorUnits(depositNumber, business.currency)
        : null;
    const values = {
      name,
      category,
      description,
      durationMin,
      // Empty or unreadable fails validation: every service shows its price.
      priceAmount:
        price.trim() === "" || Number.isNaN(amount)
          ? undefined
          : toMinorUnits(amount, business.currency),
      paymentMode,
      depositAmount,
      mode,
      bufferBeforeMin,
      bufferAfterMin,
      listed,
      active,
      availableWeekdays: availableWeekdays.length > 0 ? availableWeekdays : null,
      minLeadHours: leadNumber,
      ...(locations.length > 1 ? { locationIds } : {}),
    };
    const result = validate(serviceSchema, values);
    const problem =
      values.priceAmount === undefined
        ? null
        : servicePaymentProblem({ paymentMode, depositAmount }, values.priceAmount);
    setErrors({ ...result.errors, ...(problem ? { depositAmount: problem } : {}) });
    if (!result.data || problem || leadInvalid) return;
    // Kept explicitly: older core schemas drop these keys during validation.
    const input = {
      ...result.data,
      availableWeekdays: values.availableWeekdays,
      minLeadHours: values.minLeadHours,
    } as ServiceInput;
    save.mutate(
      { id: service?.id, input },
      {
        onSuccess: () => {
          toast.success(service ? t("common.saved") : t("services.created"));
          onClose();
        },
      },
    );
  };

  const durations = DURATIONS.includes(durationMin)
    ? DURATIONS
    : [...DURATIONS, durationMin].sort((a, b) => a - b);

  return (
    <Modal
      open
      onClose={onClose}
      title={service ? t("services.edit") : t("services.new")}
      footer={
        <>
          {service && (
            <Button
              variant="ghost"
              className="mr-auto text-red-600 hover:bg-red-50 hover:text-red-700"
              loading={remove.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: t("services.deleteTitle", { name: service.name }),
                  description: t("services.deleteBody"),
                  confirmLabel: t("common.delete"),
                  tone: "danger",
                });
                if (ok) {
                  remove.mutate(service.id, {
                    onSuccess: () => {
                      toast.success(t("services.deleted"));
                      onClose();
                    },
                  });
                }
              }}
            >
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="service-form" loading={save.isPending}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="service-form" onSubmit={submit} noValidate className="space-y-4">
        {(save.isError || remove.isError) && (
          <Alert>{errorMessage(t, save.error ?? remove.error)}</Alert>
        )}
        <Field label={t("fields.serviceName")} error={fieldMessage(t, "name", errors.name)}>
          {(props) => (
            <Input
              {...props}
              placeholder={t("services.namePlaceholder")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field label={t("services.category")} optional hint={t("services.categoryHint")}>
          {(props) => (
            <>
              <Input
                {...props}
                list="service-categories"
                placeholder={t("services.categoryPlaceholder")}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              />
              <datalist id="service-categories">
                {categories.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("fields.duration")}>
            {(props) => (
              <Select
                {...props}
                value={durationMin}
                onChange={(event) => setDurationMin(Number(event.target.value))}
              >
                {durations.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {formatDuration(minutes)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label={t("fields.price")}
            error={fieldMessage(t, "priceAmount", errors.priceAmount)}
          >
            {(props) => (
              <MoneyInput
                {...props}
                currency={business.currency}
                value={price}
                onChange={(event) => setPrice(event.target.value.replace(/[^\d.,]/g, ""))}
              />
            )}
          </Field>
        </div>
        <Field label={t("fields.description")} optional>
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              className="min-h-0"
              placeholder={t("services.descriptionPlaceholder")}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </Field>
        {canMeet && (
          <Field label={t("services.modeLabel")} hint={t(`services.modeHints.${mode}`)}>
            {(props) => (
              <Select
                {...props}
                value={mode}
                onChange={(event) => setMode(event.target.value as ServiceMode)}
              >
                {SERVICE_MODES.map((option) => (
                  <option key={option} value={option}>
                    {t(`services.modes.${option}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("services.bufferBefore")} hint={t("services.bufferHint")}>
            {(props) => (
              <Select
                {...props}
                value={bufferBeforeMin}
                onChange={(event) => setBufferBefore(Number(event.target.value))}
              >
                {marginOptions(bufferBeforeMin).map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes === 0 ? t("services.bufferNone") : formatDuration(minutes)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("services.bufferAfter")}>
            {(props) => (
              <Select
                {...props}
                value={bufferAfterMin}
                onChange={(event) => setBufferAfter(Number(event.target.value))}
              >
                {marginOptions(bufferAfterMin).map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes === 0 ? t("services.bufferNone") : formatDuration(minutes)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {locations.length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-zinc-800">
              {t("services.locationsLabel")}
            </legend>
            <Checklist
              label={t("services.locationsLabel")}
              value={locationIds}
              onChange={setLocationIds}
              items={locations.map((location) => ({ id: location.id, label: location.name }))}
            />
          </fieldset>
        )}
        <div className="space-y-4 border-t border-zinc-100 pt-4">
          <Field
            label={t("services.paymentLabel")}
            hint={
              payments.data?.connection
                ? t(`services.paymentHints.${paymentMode}`)
                : t("services.paymentConnectFirst")
            }
            error={
              paymentMode === "deposit"
                ? undefined
                : fieldMessage(t, "depositAmount", errors.depositAmount)
            }
          >
            {(props) => (
              <Select
                {...props}
                disabled={!payments.data?.connection}
                value={paymentMode}
                onChange={(event) => setPaymentMode(event.target.value as ServicePaymentMode)}
              >
                {SERVICE_PAYMENT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`services.paymentModes.${mode}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {paymentMode === "deposit" && (
            <Field
              label={t("services.depositLabel")}
              error={fieldMessage(t, "depositAmount", errors.depositAmount)}
            >
              {(props) => (
                <MoneyInput
                  {...props}
                  currency={business.currency}
                  value={deposit}
                  onChange={(event) => setDeposit(event.target.value.replace(/[^\d.,]/g, ""))}
                />
              )}
            </Field>
          )}
        </div>
        <div className="space-y-4 border-t border-zinc-100 pt-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-zinc-800">
              {t("services.availableWeekdays")}
            </legend>
            <p className="text-[13px] text-zinc-500">{t("services.availableWeekdaysHint")}</p>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const selected = availableWeekdays.includes(day.iso);
                return (
                  <button
                    key={day.iso}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      setAvailableWeekdays((current) =>
                        selected
                          ? current.filter((value) => value !== day.iso)
                          : [...current, day.iso].sort((a, b) => a - b),
                      )
                    }
                    className={cn(
                      "min-h-11 min-w-11 rounded-md border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40",
                      selected
                        ? "border-brand-500 bg-brand-50 text-brand-700 ring-1 ring-brand-500"
                        : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300",
                    )}
                  >
                    {t(`services.weekdays.${day.key}`)}
                  </button>
                );
              })}
            </div>
            <p className="text-[13px] text-zinc-500">
              {t(
                availableWeekdays.length === 0
                  ? "services.availableWeekdaysAll"
                  : "services.availableWeekdaysSelected",
              )}
            </p>
          </fieldset>
          <Field
            label={t("services.minLeadHours")}
            hint={t("services.minLeadHoursHint")}
            error={leadInvalid || errors.minLeadHours ? t("services.minLeadHoursError") : undefined}
          >
            {(props) => (
              <Input
                {...props}
                type="number"
                inputMode="numeric"
                min="0"
                max={MAX_LEAD_HOURS}
                step="1"
                className="h-11"
                value={minLeadHours}
                onChange={(event) => setMinLeadHours(event.target.value.replace(/[^\d]/g, ""))}
              />
            )}
          </Field>
          <Switch
            checked={active}
            onChange={setActive}
            label={t("services.active")}
            description={t("services.activeHint")}
          />
          <Switch
            checked={listed}
            onChange={setListed}
            label={t("services.listed")}
            description={t("services.listedHint")}
          />
        </div>
      </form>
    </Modal>
  );
}
