import { ArrowLeft, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, NavLink } from "react-router";
import { Logo } from "../components/brand.tsx";
import { cn } from "../lib/cn.ts";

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
  const key = DOC_KEY[doc];
  return (
    <div className="light min-h-dvh bg-zinc-50 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="Nyspero">
            <Logo />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-600 hover:text-zinc-900"
          >
            <ArrowLeft className="size-4" aria-hidden />
            {t("legal.backHome")}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <nav aria-label={t("legal.scope")} className="flex flex-wrap gap-2">
          {DOCS.map(({ path, key: docKey }) => (
            <NavLink
              key={path}
              to={`/${path}`}
              className={({ isActive }) =>
                cn(
                  "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-brand-600 text-on-brand"
                    : "bg-white text-zinc-600 ring-1 ring-zinc-200 hover:text-zinc-900",
                )
              }
            >
              {t(`legal.nav.${docKey}`)}
            </NavLink>
          ))}
        </nav>

        <p className="mt-8 flex items-center gap-2 text-xs font-medium tracking-wide text-brand-700 uppercase">
          <FileText className="size-4" aria-hidden />
          {t("legal.scope")}
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-zinc-900 sm:text-4xl">
          {t(`legal.${key}.title`)}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-zinc-600">{t(`legal.${key}.intro`)}</p>

        <div className="mt-10 space-y-8">
          {SECTIONS[doc].map(([titleKey, bodyKey]) => (
            <section key={titleKey} className="rounded-2xl border border-zinc-200 bg-white p-6">
              <h2 className="text-base font-semibold text-zinc-900">{t(titleKey)}</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600">{t(bodyKey)}</p>
            </section>
          ))}
        </div>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-200 pt-6 text-xs text-zinc-500">
          <span>© {new Date().getFullYear()} Nyspero</span>
          <nav className="flex flex-wrap gap-4">
            {DOCS.map(({ path, key: docKey }) => (
              <Link key={path} to={`/${path}`} className="hover:text-zinc-900">
                {t(`legal.nav.${docKey}`)}
              </Link>
            ))}
          </nav>
        </footer>
      </main>
    </div>
  );
}
