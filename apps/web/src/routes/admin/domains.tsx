import type { TFunction } from "i18next";
import { Globe, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConfirm } from "../../components/confirm.tsx";
import { SettingsCard } from "../../components/controls.tsx";
import { toast } from "../../components/toast.tsx";
import { Alert, Badge, Button, CopyField, Field, Input, Spinner } from "../../components/ui.tsx";
import {
  type CnameRecord,
  type Domain,
  type DomainCreateResult,
  type DomainState,
  dnsInstructions,
  useDomainMutations,
  useDomains,
} from "../../lib/domains.ts";
import { apiFieldErrors, errorMessage, type FieldErrors, fieldMessage } from "../../lib/forms.ts";
import { formatDate } from "../../lib/locale.ts";
import { useBusinessContext } from "./business.tsx";

const SSL_FAILURE_STATES = new Set([
  "validation_failed",
  "validation_timed_out",
  "issuance_failed",
  "deployment_timed_out",
  "kicked_to_corner",
  "failed",
  "deleted",
]);

const STATE_TONES: Record<DomainState, "success" | "warning" | "danger" | "neutral"> = {
  pendiente_dns: "warning",
  verificando: "warning",
  activo: "success",
  error: "danger",
  revocado: "neutral",
};

/** Settings → Custom domain: the business's own hostname with a real Cloudflare SSL cert. */
export function DomainsTab() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "es";
  const { business } = useBusinessContext();
  const list = useDomains(business.id);
  const { create, verify, setPrincipal, remove } = useDomainMutations(business.id);
  const confirm = useConfirm();
  const [hostname, setHostname] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [actionError, setActionError] = useState<unknown>(null);
  const [created, setCreated] = useState<DomainCreateResult | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = hostname.trim().toLowerCase().replace(/.+$/, "");
    if (!clean) return;
    setActionError(null);
    create.mutate(clean, {
      onSuccess: (result) => {
        setCreated(result);
        setHostname("");
        setErrors({});
        toast.success(t("domainSettings.added"));
      },
      onError: (error) => {
        setActionError(error);
        setErrors(apiFieldErrors(error));
        toast.error(errorMessage(t, error));
      },
    });
  };

  const askRevoke = async (domain: Domain) => {
    const ok = await confirm({
      title: t("domainSettings.revokeTitle", { hostname: domain.hostname }),
      description: t("domainSettings.revokeBody"),
      confirmLabel: t("domainSettings.revoke"),
      tone: "danger",
    });
    if (!ok) return;
    setActionError(null);
    remove.mutate(domain.id, {
      onSuccess: () => {
        if (created?.domain.id === domain.id) setCreated(null);
        toast.success(t("domainSettings.revoked"));
      },
      onError: (error) => {
        setActionError(error);
        toast.error(errorMessage(t, error));
      },
    });
  };

  const cnameTarget = list.data?.cnameTarget ?? null;
  const domains = list.data?.domains ?? [];
  const cfMissing =
    actionError instanceof Error &&
    "code" in actionError &&
    actionError.code === "cloudflare_not_configured";

  return (
    <div className="space-y-5">
      <SettingsCard title={t("domainSettings.title")} description={t("domainSettings.description")}>
        {cfMissing && <Alert>{t("errors.cloudflare_not_configured")}</Alert>}
        {list.isSuccess && !cnameTarget && <Alert tone="info">{t("domainSettings.noCname")}</Alert>}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Field
            label={t("domainSettings.hostnameLabel")}
            hint={t("domainSettings.formHint")}
            error={fieldMessage(t, "hostname", errors.hostname)}
            className="min-w-64 flex-1"
          >
            {(props) => (
              <Input
                {...props}
                value={hostname}
                placeholder={t("domainSettings.hostnamePlaceholder")}
                autoComplete="off"
                spellCheck={false}
                disabled={create.isPending}
                onChange={(event) => setHostname(event.target.value)}
              />
            )}
          </Field>
          <Button type="submit" loading={create.isPending} disabled={!hostname.trim() || cfMissing}>
            <Globe className="size-4" aria-hidden />
            {t("domainSettings.add")}
          </Button>
        </form>
        {actionError !== null && !cfMissing && <Alert>{errorMessage(t, actionError)}</Alert>}
      </SettingsCard>

      <SettingsCard
        title={t("domainSettings.listTitle")}
        description={t("domainSettings.principalHint")}
        action={
          <Button
            variant="secondary"
            size="sm"
            loading={list.isFetching}
            onClick={() => list.refetch()}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            {t("domainSettings.refresh")}
          </Button>
        }
      >
        {list.isPending ? (
          <Spinner />
        ) : list.isError ? (
          <Alert>{errorMessage(t, list.error)}</Alert>
        ) : domains.length === 0 && !created ? (
          <p className="text-sm text-zinc-500">{t("domainSettings.empty")}</p>
        ) : (
          <div className="space-y-4">
            {created && !domains.some((domain) => domain.id === created.domain.id) && (
              <DomainCard
                domain={created.domain}
                cnameTarget={cnameTarget}
                cname={created.cname}
                language={language}
                busy={create.isPending}
                canVerify={false}
                verifying={false}
                makingPrincipal={false}
                revoking={false}
                onVerify={() => undefined}
                onMakePrincipal={() => undefined}
                onRevoke={() => undefined}
              />
            )}
            {domains.map((domain) => {
              const instructions = dnsInstructions(domain, cnameTarget);
              const canVerify =
                Boolean(instructions.txt && instructions.cname) &&
                domain.estado !== "activo" &&
                domain.estado !== "revocado";
              return (
                <DomainCard
                  key={domain.id}
                  domain={domain}
                  cnameTarget={cnameTarget}
                  cname={created?.domain.id === domain.id ? created.cname : null}
                  language={language}
                  busy={false}
                  canVerify={canVerify}
                  verifying={verify.isPending && verify.variables === domain.id}
                  makingPrincipal={setPrincipal.isPending && setPrincipal.variables === domain.id}
                  revoking={remove.isPending && remove.variables === domain.id}
                  onVerify={() => {
                    setActionError(null);
                    verify.mutate(domain.id, {
                      onSuccess: () => toast.success(t("domainSettings.verified")),
                      onError: (error) => {
                        setActionError(error);
                        toast.error(errorMessage(t, error));
                      },
                    });
                  }}
                  onMakePrincipal={() => {
                    setActionError(null);
                    setPrincipal.mutate(domain.id, {
                      onSuccess: () => toast.success(t("domainSettings.principalSet")),
                      onError: (error) => {
                        setActionError(error);
                        toast.error(errorMessage(t, error));
                      },
                    });
                  }}
                  onRevoke={() => askRevoke(domain)}
                />
              );
            })}
          </div>
        )}
      </SettingsCard>
    </div>
  );
}

/** One domain with its real state, SSL status, copyable DNS lines and actions. */
function DomainCard({
  domain,
  cnameTarget,
  cname,
  language,
  busy,
  canVerify,
  verifying,
  makingPrincipal,
  revoking,
  onVerify,
  onMakePrincipal,
  onRevoke,
}: {
  domain: Domain;
  cnameTarget: string | null;
  cname: CnameRecord | null;
  language: string;
  busy: boolean;
  canVerify: boolean;
  verifying: boolean;
  makingPrincipal: boolean;
  revoking: boolean;
  onVerify: () => void;
  onMakePrincipal: () => void;
  onRevoke: () => void;
}) {
  const { t } = useTranslation();
  const { cname: cnameLine, txt: txtLine } = dnsInstructions(domain, cnameTarget, cname);
  const sslStatus = domain.sslStatus;
  const sslFailed =
    (sslStatus != null && SSL_FAILURE_STATES.has(sslStatus.toLowerCase())) ||
    domain.estado === "error";

  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="break-all font-mono text-sm font-medium text-zinc-900">
              {domain.hostname}
            </p>
            <Badge tone={STATE_TONES[domain.estado]}>
              {t(`domainSettings.states.${domain.estado}`)}
            </Badge>
            {domain.esPrincipal && <Badge tone="brand">{t("domainSettings.principal")}</Badge>}
          </div>
          <p className="flex items-center gap-1.5 text-[13px] text-zinc-500">
            <ShieldCheck className="size-3.5" aria-hidden />
            <span>{sslLabel(t, sslStatus, sslFailed)}</span>
            {sslStatus && <span className="font-mono text-xs text-zinc-400">· {sslStatus}</span>}
            {domain.verifiedAt && (
              <span>
                ·{" "}
                {t("domainSettings.verifiedAt", { date: formatDate(domain.verifiedAt, language) })}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={verifying}
            disabled={busy || !canVerify}
            title={canVerify ? undefined : t("domainSettings.verifyHint")}
            onClick={onVerify}
          >
            {t("domainSettings.verify")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            loading={makingPrincipal}
            disabled={busy || domain.estado !== "activo" || domain.esPrincipal}
            title={domain.estado !== "activo" ? t("domainSettings.principalActiveHint") : undefined}
            onClick={onMakePrincipal}
          >
            {t("domainSettings.makePrincipal")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            loading={revoking}
            disabled={busy || domain.estado === "revocado"}
            onClick={onRevoke}
          >
            <Trash2 className="size-3.5" aria-hidden />
            {t("domainSettings.revoke")}
          </Button>
        </div>
      </div>

      <div className="mt-4 space-y-3 border-t border-zinc-200 pt-4">
        <p className="text-[13px] font-medium text-zinc-800">{t("domainSettings.dnsTitle")}</p>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-zinc-700">
              {t("domainSettings.cnameTitle")}
            </p>
            {cnameLine ? (
              <CopyField value={cnameLine} label={t("domainSettings.cnameTitle")} />
            ) : (
              <p className="text-[13px] text-zinc-500">{t("domainSettings.noCname")}</p>
            )}
            <p className="text-xs text-zinc-500">{t("domainSettings.cnameHint")}</p>
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-zinc-700">{t("domainSettings.txtTitle")}</p>
            {txtLine ? (
              <CopyField value={txtLine} label={t("domainSettings.txtTitle")} />
            ) : (
              <p className="text-[13px] text-zinc-500">{t("domainSettings.noTxt")}</p>
            )}
            <p className="text-xs text-zinc-500">{t("domainSettings.txtHint")}</p>
          </div>
        </div>
        <p className="text-xs text-zinc-500">{t("domainSettings.verifyHint")}</p>
      </div>
    </div>
  );
}

function sslLabel(t: TFunction, sslStatus: string | null, failed: boolean) {
  if (!sslStatus) return t("domainSettings.ssl.none");
  if (sslStatus.toLowerCase() === "active") return t("domainSettings.ssl.active");
  if (failed) return t("domainSettings.ssl.failed");
  return t("domainSettings.ssl.pending");
}
