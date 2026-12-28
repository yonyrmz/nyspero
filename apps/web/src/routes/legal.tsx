import { ArrowLeft, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, NavLink } from "react-router";
import { Logo } from "../components/brand.tsx";
import { cn } from "../lib/cn.ts";
import { useAppTheme } from "../lib/theme.ts";

export type LegalDoc = "privacidad" | "terminos" | "data-deletion";

const DOCS: { path: LegalDoc; key: "privacy" | "terms" | "dataDeletion" }[] = [
  { path: "privacidad", key: "privacy" },
  { path: "terminos", key: "terms" },
  { path: "data-deletion", key: "dataDeletion" },
];

const DOC_KEY: Record<LegalDoc, "privacy" | "terms" | "dataDeletion"> = {
  privacidad: "privacy",
  terminos: "terms",
  "data-deletion": "dataDeletion",
};

/** Each document's sections, in order, as exact translation key pairs. */
const SECTIONS = {
  privacidad: [
    ["legal.privacy.controller.title", "legal.privacy.controller.body"],
    ["legal.privacy.collected.title", "legal.privacy.collected.body"],
    ["legal.privacy.purposes.title", "legal.privacy.purposes.body"],
    ["legal.privacy.retention.title", "legal.privacy.retention.body"],
    ["legal.privacy.recipients.title", "legal.privacy.recipients.body"],
    ["legal.privacy.rights.title", "legal.privacy.rights.body"],
    ["legal.privacy.security.title", "legal.privacy.security.body"],
    ["legal.privacy.contact.title", "legal.privacy.contact.body"],
  ],
  terminos: [
    ["legal.terms.service.title", "legal.terms.service.body"],
    ["legal.terms.account.title", "legal.terms.account.body"],
    ["legal.terms.trialAndPlans.title", "legal.terms.trialAndPlans.body"],
    ["legal.terms.responsibilities.title", "legal.terms.responsibilities.body"],
    ["legal.terms.availability.title", "legal.terms.availability.body"],
    ["legal.terms.termination.title", "legal.terms.termination.body"],
    ["legal.terms.law.title", "legal.terms.law.body"],
  ],
  "data-deletion": [
    ["legal.dataDeletion.export.title", "legal.dataDeletion.export.body"],
    ["legal.dataDeletion.deletion.title", "legal.dataDeletion.deletion.body"],
    ["legal.dataDeletion.requests.title", "legal.dataDeletion.requests.body"],
    ["legal.dataDeletion.backups.title", "legal.dataDeletion.backups.body"],
  ],
} as const;

/** Apex legal pages: privacy (Ley 25.326), terms and real data deletion/export. */
export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { t } = useTranslation();
  useAppTheme();
  const key = DOC_KEY[doc];
  return (
    <div className="nyspero-landing min-h-dvh">
      <header className="nl-header">
        <div className="nl-container nl-header-inner">
          <div className="nl-header-side">
            <Link
              to="/"
              aria-label={t("legal.backHome")}
              className="nl-pill nl-pill-outline min-h-11"
            >
              <ArrowLeft className="size-4 shrink-0" aria-hidden />
              <span className="hidden truncate sm:inline">{t("legal.backHome")}</span>
            </Link>
          </div>
          <Link
            to="/"
            aria-label="Nyspero"
            className="nl-wordmark inline-flex min-h-11 min-w-0 items-center"
          >
            <Logo className="nl-wordmark-inner" />
          </Link>
          <div className="nl-header-side nl-header-side--end" />
        </div>
      </header>

      <main className="nl-container nl-legal">
        <nav aria-label={t("legal.scope")} className="nl-legal-nav flex flex-wrap gap-2">
          {DOCS.map(({ path, key: docKey }) => (
            <NavLink
              key={path}
              to={`/${path}`}
              className={({ isActive }) =>
                cn("nl-pill min-h-11", isActive ? "nl-pill-ink" : "nl-pill-outline")
              }
            >
              <span className="truncate">{t(`legal.nav.${docKey}`)}</span>
            </NavLink>
          ))}
        </nav>

        <div className="nl-legal-intro">
          <p className="nl-kicker nl-legal-kicker flex items-start gap-2">
            <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{t("legal.scope")}</span>
          </p>
          <h1 className="nl-h1 mt-5">{t(`legal.${key}.title`)}</h1>
          <p className="nl-body nl-legal-lead mt-4">{t(`legal.${key}.intro`)}</p>
        </div>

        <div className="nl-legal-sections">
          {SECTIONS[doc].map(([titleKey, bodyKey]) => (
            <section key={titleKey} className="nl-card nl-legal-section">
              <h2 className="nl-card-title">{t(titleKey)}</h2>
              <p className="nl-body nl-body--small nl-legal-copy mt-3">{t(bodyKey)}</p>
            </section>
          ))}
        </div>
      </main>

      <footer className="nl-footer nl-legal-footer">
        <div className="nl-container nl-footer-inner">
          <span className="nl-footer-copy break-words">© {new Date().getFullYear()} Nyspero</span>
          <nav className="nl-footer-nav flex flex-wrap" aria-label={t("landing.legalLink")}>
            {DOCS.map(({ path, key: docKey }) => (
              <Link key={path} to={`/${path}`} className="nl-footer-link min-h-11 break-words">
                {t(`legal.nav.${docKey}`)}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
