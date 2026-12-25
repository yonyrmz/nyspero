import { useTranslation } from "react-i18next";
import { createBrowserRouter, Link, Navigate } from "react-router";
import { buttonClass, Spinner } from "./components/ui.tsx";
import { useHost } from "./lib/host.ts";
import { LandingPage } from "./routes/landing.tsx";
import { LegalPage } from "./routes/legal.tsx";
import { PublicBookingPage } from "./routes/public-page.tsx";
import { SurveyPage } from "./routes/survey-page.tsx";

/** On a business host "/" is the booking page; on the apex it's Nyspero's landing. */
function HostHome() {
  const host = useHost();
  if (host.isPending) return <Spinner className="min-h-screen" />;
  if (host.data?.slug && !host.data.isApex) {
    return <PublicBookingPage slugFromHost={host.data.slug} />;
  }
  return <LandingPage />;
}

function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
      <h1 className="text-xl font-semibold">{t("notFound.title")}</h1>
      <Link to="/" className={buttonClass({ variant: "secondary" })}>
        {t("notFound.home")}
      </Link>
    </div>
  );
}

// The admin panel loads in its own chunk so the public booking page stays light on phones.
const admin = () => import("./routes/admin/index.ts");
const page = (name: keyof Awaited<ReturnType<typeof admin>>) => async () => ({
  Component: (await admin())[name],
});

export const router = createBrowserRouter([
  { path: "/", element: <HostHome /> },
  { path: "/setup", lazy: page("SetupPage") },
  {
    path: "/registro",
    lazy: async () => ({ Component: (await import("./routes/registro.tsx")).RegistroPage }),
  },
  {
    path: "/superadmin",
    lazy: async () => ({ Component: (await import("./routes/superadmin.tsx")).SuperadminPage }),
  },
  { path: "/privacidad", element: <LegalPage doc="privacidad" /> },
  { path: "/terminos", element: <LegalPage doc="terminos" /> },
  { path: "/data-deletion", element: <LegalPage doc="data-deletion" /> },
  { path: "/login", lazy: page("LoginPage") },
  { path: "/forgot-password", lazy: page("ForgotPasswordPage") },
  { path: "/reset-password", lazy: page("ResetPasswordPage") },
  { path: "/invite/:token", lazy: page("InvitePage") },
  {
    path: "/admin",
    lazy: page("AdminLayout"),
    children: [
      { index: true, lazy: page("BusinessesPage") },
      { path: "businesses", element: <Navigate to="/admin" replace /> },
      { path: "businesses/new", lazy: page("NewBusinessPage") },
      { path: "account", lazy: page("AccountPage") },
      { path: "channels", lazy: page("ChannelsPage") },
      { path: "deliveries", lazy: page("DeliveriesPage") },
      // Links from before short ids: /admin/businesses/<uuid>/… → /admin/<short id>/….
      { path: "businesses/:businessId/*", lazy: page("LegacyBusinessRedirect") },
      {
        path: ":businessCode",
        lazy: page("BusinessLayout"),
        children: [
          { index: true, lazy: page("AgendaPage") },
          { path: "sala-espera", lazy: page("WaitingRoomPage") },
          { path: "onboarding", lazy: page("OnboardingPage") },
          { path: "sales", lazy: page("SalesPage") },
          { path: "cash", lazy: page("CashPage") },
          { path: "gift-cards", lazy: page("GiftCardsPage") },
          { path: "inventory", lazy: page("InventoryPage") },
          { path: "reports", lazy: page("ReportsPage") },
          { path: "surveys", lazy: page("SurveysPage") },
          { path: "customers", lazy: page("CustomersPage") },
          { path: "locations", lazy: page("LocationsPage") },
          { path: "services", lazy: page("ServicesPage") },
          { path: "booking-links", lazy: page("BookingLinksPage") },
          { path: "professionals", lazy: page("ProfessionalsPage") },
          { path: "hours", lazy: page("HoursPage") },
          { path: "settings", lazy: page("SettingsPage") },
          { path: "automations/:automationId", lazy: page("AutomationBuilderPage") },
          { path: "access", lazy: page("BusinessAccessPage") },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
  // Must stay last: any other single segment is a business booking page.
  { path: "/e/:code", element: <SurveyPage /> },
  { path: "/:slug/login", lazy: page("BusinessLoginPage") },
  // One of the business's booking links: the same page, with that link's services.
  { path: "/:slug/:link", element: <PublicBookingPage /> },
  { path: "/:slug", element: <PublicBookingPage /> },
  { path: "*", element: <NotFoundPage /> },
]);
