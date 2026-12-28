import { formatPrice } from "@nyspero/core";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Link2,
  Mail,
  Menu,
  MessageCircle,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { AgendaPreview } from "../components/agenda-preview.tsx";
import { LanguageSwitcher, Logo } from "../components/brand.tsx";
import { buttonClass } from "../components/ui.tsx";
import { cn } from "../lib/cn.ts";
import { usePlanes } from "../lib/saas.ts";
import { useAppTheme } from "../lib/theme.ts";

const STEPS = [
  { icon: CalendarDays, title: "oneTitle", body: "oneBody" },
  { icon: Smartphone, title: "twoTitle", body: "twoBody" },
  { icon: MessageCircle, title: "threeTitle", body: "threeBody" },
] as const;

/** The frame is a real product view, so its states come from existing translated strings. */
const AGENDA_STATUS = [
  "landing.heroNote1Title",
  "landing.heroNote1Body",
  "landing.agendaToday",
] as const;
const AGENDA_TONES = ["nl-status-menta", "nl-status-info", "nl-status-nispero"] as const;

const TICKER_ITEMS = [
  { key: "whatsapp", icon: "/icons/whatsapp.svg" },
  { key: "mercadopago", icon: "/icons/mercadopago.svg" },
  { key: "calendar", icon: "/icons/google-calendar.svg" },
  { key: "email", glyph: Mail },
  { key: "link", glyph: Link2 },
] as const;

const LEGAL_LINKS = [
  { to: "/privacidad", label: "legal.nav.privacy" },
  { to: "/terminos", label: "legal.nav.terms" },
  { to: "/data-deletion", label: "legal.nav.dataDeletion" },
] as const;

const MENU_LINKS = [
  { href: "#agenda", label: "landing.agendaTitle" },
  { href: "#pasos", label: "landing.stepsTitle" },
  { href: "#planes", label: "landing.pricingTitle" },
] as const;

function splitList(value: string, separator: string) {
  return value
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Landing in the sign-in pages' look: brand/zinc, Inter, floating card and dark panel. */
export function LandingPage() {
  const { t } = useTranslation();
  useAppTheme();
  const planes = usePlanes();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  const activePlans = (planes.data ?? []).filter((plan) => plan.activo !== false);
  const tickerLabels = TICKER_ITEMS.map((item) => t(`landing.ticker.${item.key}`));
  const slots = splitList(t("landing.agendaSlots"), "|")
    .map((entry) => {
      const [time = "", ...service] = entry.split("·");
      return { time: time.trim(), service: service.join("·").trim() };
    })
    .filter((slot) => slot.time || slot.service)
    .slice(0, 3);
  const [headlineFirst = "Nyspero", ...headlineRest] = t("landing.headline").split(" ");
  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="nyspero-landing min-h-dvh">
      <header className="nl-header">
        <div className="nl-container nl-header-inner">
          <div className="nl-header-side">
            <button
              type="button"
              className="nl-menu-btn min-h-11"
              aria-label={menuOpen ? t("common.close") : t("common.open")}
              aria-expanded={menuOpen}
              aria-controls="nyspero-menu"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? (
                <X className="size-5" aria-hidden />
              ) : (
                <Menu className="size-5" aria-hidden />
              )}
            </button>
          </div>
          <Link
            to="/"
            aria-label="Nyspero"
            onClick={closeMenu}
            className="nl-wordmark inline-flex min-h-11 min-w-0 items-center"
          >
            <Logo className="nl-wordmark-inner" />
          </Link>
          <div className="nl-header-side nl-header-side--end">
            <Link
              to="/login"
              onClick={closeMenu}
              className={buttonClass({
                variant: "ghost",
                size: "sm",
                className: "nl-pill nl-pill-outline h-auto min-h-11",
              })}
            >
              <span className="truncate">{t("landing.login")}</span>
            </Link>
          </div>
        </div>
        <div id="nyspero-menu" className="nl-menu-panel" hidden={!menuOpen}>
          <div className="nl-container nl-menu-inner">
            <LanguageSwitcher className="nyspero-lang min-h-11" />
            <Link
              to="/registro"
              onClick={closeMenu}
              className={buttonClass({
                variant: "secondary",
                className: "nl-pill nl-pill-nispero h-auto min-h-11 w-full",
              })}
            >
              <span className="truncate">{t("landing.cta")}</span>
              <ArrowRight className="size-4 shrink-0" aria-hidden />
            </Link>
            {MENU_LINKS.map(({ href, label }) => (
              <a key={href} href={href} onClick={closeMenu} className="nl-menu-link min-h-11">
                <span className="truncate">{t(label)}</span>
              </a>
            ))}
          </div>
        </div>
      </header>

      <main>
        {/* 1. Hero: the form-side card beside the sign-in panel, with the real agenda on wide screens. */}
        <section className="nl-hero overflow-x-hidden">
          <div className="nl-container nl-hero-grid">
            <div className="nl-hero-card min-w-0">
              <p className="nl-eyebrow nl-enter inline-block">{t("landing.eyebrow")}</p>
              <h1 className="nl-h1 nl-enter nl-delay-1 mt-5">
                <span className="nl-black">{headlineFirst}</span> {headlineRest.join(" ")}
              </h1>
              <p className="nl-body nl-enter nl-delay-2 mt-4">{t("landing.subtitle")}</p>
              <div className="nl-hero-actions nl-enter nl-delay-3 mt-8 flex flex-wrap items-center gap-3">
                <Link
                  to="/registro"
                  className={buttonClass({
                    size: "lg",
                    className: "nl-pill nl-pill-ink rounded-xl px-6",
                  })}
                >
                  <span className="truncate">{t("landing.cta")}</span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                </Link>
                <Link to="/login" className="nl-text-link inline-flex min-h-11 items-center">
                  {t("landing.login")}
                </Link>
              </div>
              <p className="nl-fineprint nl-enter nl-delay-4 mt-5 break-words">
                {t("landing.trial")} · {t("landing.badge")}
              </p>
            </div>

            {/* `light` keeps the panel's brand-900/800 tones when the page is in the dark theme. */}
            <aside className="nl-panel light nl-enter nl-delay-2" aria-label="Nyspero">
              <div className="panel-drift nl-panel-blob nl-panel-blob--one" aria-hidden />
              <div className="panel-drift-slow nl-panel-blob nl-panel-blob--two" aria-hidden />
              <div className="nl-panel-copy">
                <span className="nl-panel-pill">Nyspero</span>
                <p className="nl-panel-title">{t("auth.headline")}</p>
                <p className="nl-panel-detail">{t("auth.detail")}</p>
                <div className="nl-notes">
                  <div className="nl-note">
                    <span className="nl-note-dot nl-note-dot--menta" aria-hidden />
                    <span className="nl-note-title">{t("landing.heroNote1Title")}</span>
                    <span className="nl-note-body truncate">{t("landing.heroNote1Body")}</span>
                  </div>
                  <div className="nl-note">
                    <span className="nl-note-dot nl-note-dot--nispero" aria-hidden />
                    <span className="nl-note-title nl-note-title--time">
                      {t("landing.heroNote2Title")}
                    </span>
                    <span className="nl-note-body truncate">{t("landing.heroNote2Body")}</span>
                  </div>
                </div>
              </div>
              <div
                className="nl-panel-glow pointer-events-none absolute right-0 bottom-0 size-[34rem] rounded-full bg-white/10 blur-3xl"
                aria-hidden
              />
              <img
                src="/nyspero-personaje.png"
                alt=""
                className="nyspero-personaje nl-panel-character pointer-events-none absolute -right-8 bottom-0 h-[74vh] min-h-[380px] max-h-[760px] w-auto max-w-[80%] object-contain object-bottom opacity-20"
              />
              <div className="nl-panel-preview hidden lg:block">
                <AgendaPreview />
              </div>
            </aside>
          </div>
        </section>

        {/* 2. Integrations, in a slow marquee. */}
        <section className="nl-ticker" aria-label={tickerLabels.join(" · ")}>
          <p className="sr-only">{tickerLabels.join(" · ")}</p>
          <div className="nl-ticker-track" aria-hidden>
            {[0, 1].map((copy) => (
              <div className="nl-ticker-copy" key={copy}>
                {TICKER_ITEMS.map((item, index) => {
                  const Icon = "icon" in item ? item.icon : null;
                  const Glyph = "glyph" in item ? item.glyph : null;
                  return (
                    <span className="nl-ticker-group" key={`${copy}-${item.key}`}>
                      <span className="nl-ticker-icon">
                        {Icon ? (
                          <img src={Icon} alt="" width={22} height={22} />
                        ) : Glyph ? (
                          <Glyph className="size-5" aria-hidden />
                        ) : null}
                      </span>
                      <span className="nl-ticker-item">{tickerLabels[index]}</span>
                      {index < TICKER_ITEMS.length - 1 && <span className="nl-ticker-sep">·</span>}
                    </span>
                  );
                })}
                <span className="nl-ticker-sep" aria-hidden>
                  ·
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 3. The product, drawn in HTML/CSS instead of a screenshot. */}
        <section id="agenda" className="nl-section nl-section--muted overflow-x-hidden">
          <div className="nl-container nl-agenda-grid">
            <div className="nl-agenda-copy min-w-0">
              <p className="nl-kicker">{t("landing.agendaEyebrow")}</p>
              <h2 className="nl-section-title mt-4">{t("landing.agendaTitle")}</h2>
              <p className="nl-body mt-5">{t("landing.agendaBody")}</p>
              <p className="nl-fineprint mt-8 flex items-start gap-2 break-words">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t("landing.madeIn")}
              </p>
            </div>
            <div className="nl-app-frame min-w-0">
              <div className="nl-frame-body">
                <div className="nl-frame-head">
                  <h3 className="nl-frame-day">{t("landing.agendaToday")}</h3>
                  <span className="nl-frame-chip">{t("landing.eyebrow")}</span>
                </div>
                <div className="nl-slot-list mt-5">
                  {slots.map((slot, index) => (
                    <div className="nl-slot" key={`${slot.time}-${slot.service}`}>
                      <span className="nl-slot-time">{slot.time}</span>
                      <span className="nl-slot-service truncate">{slot.service}</span>
                      <span
                        className={cn("nl-slot-status", AGENDA_TONES[index] ?? AGENDA_TONES[0])}
                      >
                        <span className="nl-status-dot" aria-hidden />
                        <span className="truncate">
                          {t(AGENDA_STATUS[index] ?? AGENDA_STATUS[0])}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Three steps on white cards. */}
        <section id="pasos" className="nl-section overflow-x-hidden">
          <div className="nl-container">
            <p className="nl-kicker">{t("landing.eyebrow")}</p>
            <h2 className="nl-section-title mt-4">{t("landing.stepsTitle")}</h2>
            <p className="nl-body mt-4">{t("landing.stepsSubtitle")}</p>
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {STEPS.map(({ icon: Icon, title, body }, index) => (
                <article key={title} className="nl-card flex flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <span className="nl-step-icon">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="nl-step-num">0{index + 1}</span>
                  </div>
                  <h3 className="nl-card-title mt-6">{t(`landing.steps.${title}`)}</h3>
                  <p className="nl-body nl-body--small mt-2">{t(`landing.steps.${body}`)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 5. Real plans, four across on wide screens, never an orphan card. */}
        <section id="planes" className="nl-section nl-section--muted overflow-x-hidden">
          <div className="nl-container">
            <p className="nl-kicker">{t("landing.badge")}</p>
            <h2 className="nl-section-title mt-4">{t("landing.pricingTitle")}</h2>
            <p className="nl-body mt-4">{t("landing.pricingSubtitle")}</p>
            {activePlans.length > 0 ? (
              <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
                {activePlans.map((plan) => (
                  <article
                    key={plan.id}
                    className={cn(
                      "nl-card flex flex-col",
                      plan.codigo === "pro" && "nl-card--accent",
                    )}
                  >
                    <h3 className="nl-card-title">{plan.nombre}</h3>
                    <p className="nl-price mt-4">
                      {formatPrice(plan.precioMensualARS, "ARS")}
                      <span className="nl-price-month">{t("landing.month")}</span>
                    </p>
                    <ul className="nl-features mt-5 flex-1">
                      <li>
                        <Check className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 break-words">
                          {t("billing.maxProfessionals")}:{" "}
                          {plan.maxProfesionales === null
                            ? t("billing.unlimited")
                            : plan.maxProfesionales}
                        </span>
                      </li>
                      <li>
                        <Check className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 break-words">
                          {t("billing.maxTurnosMes")}:{" "}
                          {plan.maxTurnosMes === null ? t("billing.unlimited") : plan.maxTurnosMes}
                        </span>
                      </li>
                      {plan.dominioPropio && (
                        <li>
                          <Check className="size-4 shrink-0" aria-hidden />
                          <span className="min-w-0 break-words">{t("billing.featureDomain")}</span>
                        </li>
                      )}
                      {plan.googleCalendar && (
                        <li>
                          <Check className="size-4 shrink-0" aria-hidden />
                          <span className="min-w-0 break-words">
                            {t("billing.featureCalendar")}
                          </span>
                        </li>
                      )}
                    </ul>
                    <Link
                      to="/registro"
                      className={buttonClass({
                        variant: "secondary",
                        className: "nl-pill nl-pill-outline mt-6 h-auto min-h-11 w-full",
                      })}
                    >
                      <span className="truncate">{t("landing.cta")}</span>
                    </Link>
                  </article>
                ))}
              </div>
            ) : (
              <p className="nl-body mt-6">{t("landing.pricingFallback")}</p>
            )}
            <p className="nl-fineprint mt-8 flex items-center gap-2 break-words">
              <ShieldCheck className="size-4 shrink-0" aria-hidden />
              {t("landing.madeIn")}
            </p>
          </div>
        </section>
      </main>

      <footer className="nl-footer">
        <div className="nl-container nl-footer-inner">
          <span className="nl-footer-copy break-words">
            © {new Date().getFullYear()} Nyspero · {t("landing.madeIn")}
          </span>
          <nav className="nl-footer-nav flex flex-wrap" aria-label={t("landing.legalLink")}>
            {LEGAL_LINKS.map(({ to, label }) => (
              <Link key={to} to={to} className="nl-footer-link min-h-11 break-words">
                {t(label)}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
