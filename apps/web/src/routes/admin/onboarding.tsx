import { ArrowRight, Check, ExternalLink, Link2, Share2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { PageHeader, PageTabs } from "../../components/controls.tsx";
import { toast } from "../../components/toast.tsx";
import { Button, CopyField } from "../../components/ui.tsx";
import { businessPath } from "../../lib/businesses.ts";
import { cn } from "../../lib/cn.ts";
import { useHost } from "../../lib/host.ts";
import { BookingLinksPage } from "./booking-links.tsx";
import { useBusinessContext } from "./business.tsx";
import { HoursPage } from "./hours.tsx";
import { ProfessionalsPage } from "./professionals.tsx";
import { ServicesPage } from "./services.tsx";

const STEPS = ["services", "team", "publish"] as const;
const TEAM_VIEWS = ["professionals", "hours"] as const;

/**
 * Three-step setup shown with ?onboarding=1 (or its own route). Every step embeds the real
 * screens of the panel instead of decorative placeholders: services, team/hours and publishing.
 */
export function OnboardingPage() {
  const { t } = useTranslation();
  const { business } = useBusinessContext();
  const navigate = useNavigate();
  const host = useHost();
  const [step, setStep] = useState(0);
  const [teamView, setTeamView] = useState<(typeof TEAM_VIEWS)[number]>("professionals");
  const [showLinks, setShowLinks] = useState(false);

  // On a tenant host "/" is the booking page; on the apex it is /<slug>.
  const bookingUrl = host.data?.slug
    ? `${window.location.origin}/`
    : `${window.location.origin}/${business.slug}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    t("onboarding.shareText", { name: business.name, url: bookingUrl }),
  )}`;

  const finish = () => {
    toast.success(t("onboarding.done"));
    navigate(businessPath(business));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("onboarding.title")}
        subtitle={t("onboarding.subtitle", { name: business.name })}
        actions={
          <Button variant="secondary" onClick={finish}>
            {t("onboarding.skip")}
          </Button>
        }
      />

      <ol aria-label={t("onboarding.stepsLabel")} className="grid gap-2 sm:grid-cols-3">
        {STEPS.map((name, index) => {
          const done = index < step;
          const current = index === step;
          return (
            <li key={name}>
              <button
                type="button"
                onClick={() => setStep(index)}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border px-3.5 py-3 text-left text-sm transition-colors",
                  current
                    ? "border-brand-300 bg-brand-50 font-semibold text-brand-900"
                    : done
                      ? "border-emerald-200 bg-emerald-50/60 font-medium text-emerald-900"
                      : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                    current
                      ? "bg-brand-600 text-on-brand"
                      : done
                        ? "bg-emerald-600 text-white"
                        : "bg-zinc-100 text-zinc-500",
                  )}
                >
                  {done ? <Check className="size-3.5" aria-hidden /> : index + 1}
                </span>
                <span>{t(`onboarding.steps.${name}`)}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {step === 0 && (
        <div className="[&>div.mb-6:first-child]:hidden">
          <ServicesPage />
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <PageTabs
            value={teamView}
            onChange={setTeamView}
            tabs={[
              { value: "professionals", label: t("onboarding.team.professionals") },
              { value: "hours", label: t("onboarding.team.hours") },
            ]}
          />
          <div className="[&>div.mb-6:first-child]:hidden">
            {teamView === "professionals" ? <ProfessionalsPage /> : <HoursPage />}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <section className="rounded-xl border border-zinc-200 bg-white p-5">
            <h2 className="text-[15px] font-semibold text-zinc-900">
              {t("onboarding.publishTitle")}
            </h2>
            <p className="mt-1 text-sm text-zinc-500">{t("onboarding.publishBody")}</p>
            <div className="mt-4 max-w-xl">
              <CopyField value={bookingUrl} label={t("onboarding.bookingUrl")} />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <a
                href={bookingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-800 shadow-xs hover:bg-zinc-50"
              >
                <ExternalLink className="size-4" aria-hidden />
                {t("onboarding.viewPage")}
              </a>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-800 shadow-xs hover:bg-zinc-50"
              >
                <Share2 className="size-4" aria-hidden />
                {t("onboarding.shareWhatsapp")}
              </a>
              <Button variant="ghost" onClick={() => setShowLinks((value) => !value)}>
                <Link2 className="size-4" aria-hidden />
                {t("onboarding.toggleLinks")}
              </Button>
              <Link
                to={`${businessPath(business)}/settings?tab=domains`}
                className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-brand-700 hover:bg-brand-50"
              >
                {t("onboarding.customDomain")}
              </Link>
            </div>
          </section>
          {showLinks && (
            <div className="[&>div.mb-6:first-child]:hidden">
              <BookingLinksPage />
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-4">
        <Button
          variant="secondary"
          disabled={step === 0}
          onClick={() => setStep((current) => Math.max(0, current - 1))}
        >
          {t("common.back")}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={() => setStep((current) => current + 1)}>
            {t("onboarding.next")}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        ) : (
          <Button onClick={finish}>{t("onboarding.finish")}</Button>
        )}
      </div>
    </div>
  );
}
