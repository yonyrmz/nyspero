import { formatPrice } from "@nyspero/core";
import {
  ArrowRight,
  CalendarDays,
  Check,
  MessageCircle,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { LanguageSwitcher, Logo } from "../components/brand.tsx";
import { buttonClass } from "../components/ui.tsx";
import { usePlanes } from "../lib/saas.ts";

const STEPS = [
  { icon: CalendarDays, title: "oneTitle", body: "oneBody" },
  { icon: Smartphone, title: "twoTitle", body: "twoBody" },
  { icon: MessageCircle, title: "threeTitle", body: "threeBody" },
] as const;

/** Apex landing: what Nyspero does, in three steps, with real ARS plans from the server. */
export function LandingPage() {
  const { t } = useTranslation();
  const planes = usePlanes();
  const activePlans = (planes.data ?? []).filter((plan) => plan.activo !== false);

  return (
    <div className="light min-h-dvh bg-zinc-50 text-zinc-900">
      <header className="sticky top-0 z-20 border-b border-zinc-200/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="Nyspero">
            <Logo />
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher />
            <Link to="/login" className={buttonClass({ variant: "ghost", size: "sm" })}>
              {t("landing.login")}
            </Link>
            <Link to="/registro" className={buttonClass({ size: "sm" })}>
              {t("landing.cta")}
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden border-b border-zinc-200/70 bg-white">
          <div className="pointer-events-none absolute -top-40 -left-32 size-[34rem] rounded-full bg-brand-100/70 blur-3xl" />
          <div className="pointer-events-none absolute -right-24 -bottom-40 size-[32rem] rounded-full bg-brand-200/40 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:py-24">
            <div>
              <span className="inline-flex items-center rounded-full bg-brand-50 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-brand-800 ring-1 ring-brand-200">
                {t("landing.badge")}
              </span>
              <h1 className="mt-6 max-w-2xl text-4xl leading-[1.08] font-bold tracking-tight text-zinc-900 sm:text-5xl lg:text-6xl">
                {t("landing.headline")}
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-zinc-600 sm:text-lg">
                {t("landing.subtitle")}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  to="/registro"
                  className={buttonClass({ className: "h-12 rounded-xl px-6 text-[15px]" })}
                >
                  {t("landing.cta")}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
                <Link
                  to="/login"
                  className={buttonClass({
                    variant: "secondary",
                    className: "h-12 rounded-xl px-6 text-[15px]",
                  })}
                >
                  {t("landing.login")}
                </Link>
              </div>
              <p className="mt-4 text-sm text-zinc-500">{t("landing.trial")}</p>
            </div>

            {/* Nyspero's character, with the same identity as in the access panel. */}
            <div className="relative flex min-h-[320px] items-end justify-center sm:min-h-[420px]">
              <div className="pointer-events-none absolute inset-x-8 bottom-0 top-8 rounded-[2.5rem] bg-gradient-to-b from-brand-50/80 to-brand-100/40 blur-2xl" />
              <img
                src="/nyspero-personaje.png"
                alt=""
                className="nyspero-personaje relative z-10 h-[48vh] max-h-[520px] min-h-[300px] w-auto max-w-full object-contain object-bottom"
              />
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
            {t("landing.stepsTitle")}
          </h2>
          <p className="mt-2 text-sm text-zinc-500 sm:text-base">{t("landing.stepsSubtitle")}</p>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, index) => (
              <article
                key={title}
                className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="text-sm font-semibold text-zinc-300 tabular-nums">
                    0{index + 1}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-semibold text-zinc-900">
                  {t(`landing.steps.${title}`)}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">
                  {t(`landing.steps.${body}`)}
                </p>
              </article>
            ))}
          </div>
        </section>

        <section className="border-y border-zinc-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
            <h2 className="text-2xl font-bold tracking-tight text-zinc-900 sm:text-3xl">
              {t("landing.pricingTitle")}
            </h2>
            <p className="mt-2 text-sm text-zinc-500 sm:text-base">
              {t("landing.pricingSubtitle")}
            </p>
            {activePlans.length > 0 ? (
              <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {activePlans.map((plan) => (
                  <article
                    key={plan.id}
                    className="flex flex-col rounded-2xl border border-zinc-200 bg-white p-6 shadow-xs"
                  >
                    <h3 className="text-base font-semibold text-zinc-900">{plan.nombre}</h3>
                    <p className="mt-3 text-2xl font-bold tracking-tight text-zinc-900 tabular-nums">
                      {formatPrice(plan.precioMensualARS, "ARS")}
                      <span className="ml-1 text-xs font-normal text-zinc-500">
                        {t("landing.month")}
                      </span>
                    </p>
                    <ul className="mt-5 flex-1 space-y-2 text-sm text-zinc-600">
                      <li className="flex items-center gap-2">
                        <Check className="size-4 shrink-0 text-brand-600" aria-hidden />
                        {t("billing.maxProfessionals")}:{" "}
                        {plan.maxProfesionales === null
                          ? t("billing.unlimited")
                          : plan.maxProfesionales}
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="size-4 shrink-0 text-brand-600" aria-hidden />
                        {t("billing.maxTurnosMes")}:{" "}
                        {plan.maxTurnosMes === null ? t("billing.unlimited") : plan.maxTurnosMes}
                      </li>
                      {plan.dominioPropio && (
                        <li className="flex items-center gap-2">
                          <Check className="size-4 shrink-0 text-brand-600" aria-hidden />
                          {t("billing.featureDomain")}
                        </li>
                      )}
                      {plan.googleCalendar && (
                        <li className="flex items-center gap-2">
                          <Check className="size-4 shrink-0 text-brand-600" aria-hidden />
                          {t("billing.featureCalendar")}
                        </li>
                      )}
                    </ul>
                    <Link
                      to="/registro"
                      className={buttonClass({ variant: "secondary", className: "mt-6 w-full" })}
                    >
                      {t("landing.cta")}
                    </Link>
                  </article>
                ))}
              </div>
            ) : (
              <p className="mt-6 text-sm text-zinc-500">{t("landing.pricingFallback")}</p>
            )}
            <p className="mt-8 flex items-center gap-2 text-sm text-zinc-500">
              <ShieldCheck className="size-4 text-brand-600" aria-hidden />
              {t("landing.madeIn")}
            </p>
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-xs text-zinc-500 sm:px-6">
        <span>
          © {new Date().getFullYear()} Nyspero · {t("landing.madeIn")}
        </span>
        <nav className="flex flex-wrap gap-4">
          <Link to="/privacidad" className="hover:text-zinc-900">
            {t("legal.nav.privacy")}
          </Link>
          <Link to="/terminos" className="hover:text-zinc-900">
            {t("legal.nav.terms")}
          </Link>
          <Link to="/data-deletion" className="hover:text-zinc-900">
            {t("legal.nav.dataDeletion")}
          </Link>
        </nav>
      </footer>
    </div>
  );
}
