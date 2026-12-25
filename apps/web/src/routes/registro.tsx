import { PASSWORD_MIN_LENGTH, slugify } from "@nyspero/core";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import { AuthLayout } from "../components/auth-layout.tsx";
import { PasswordInput } from "../components/controls.tsx";
import { Alert, Button, Field, Input, Spinner } from "../components/ui.tsx";
import { apiFieldErrors, errorMessage, type FieldErrors, fieldMessage } from "../lib/forms.ts";
import { useHost } from "../lib/host.ts";
import { slugProblem, useRegistro, useSlugAvailability, validSlug } from "../lib/saas.ts";

/** Apex self-service signup: creates the account, a 14-day trial and the tenant's subdomain. */
export function RegistroPage() {
  const { t } = useTranslation();
  const host = useHost();
  const registro = useRegistro();
  const [values, setValues] = useState({
    nombre: "",
    slug: "",
    email: "",
    password: "",
    cuit: "",
  });
  const [slugEdited, setSlugEdited] = useState(false);
  const [debouncedSlug, setDebouncedSlug] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSlug(values.slug.trim()), 300);
    return () => clearTimeout(timer);
  }, [values.slug]);

  const availability = useSlugAvailability(debouncedSlug);

  if (host.isPending) return <Spinner className="min-h-screen" />;
  // Registration belongs to the apex; on a business host the customer lands on its booking page.
  if (host.data?.slug || !host.data?.isApex) return <Navigate to="/" replace />;

  const apexHost = host.data.origin.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const slug = values.slug.trim();
  const problem = slug !== "" ? slugProblem(slug) : null;
  const slugFormatError = problem ? `slug_${problem}` : undefined;
  const slugChecking = availability.isFetching && validSlug(slug);
  const slugTaken = availability.isSuccess && availability.data === false && debouncedSlug === slug;
  const slugAvailable =
    availability.isSuccess && availability.data === true && debouncedSlug === slug;
  const serverErrors = apiFieldErrors(registro.error);
  const allErrors: FieldErrors = {
    ...serverErrors,
    ...errors,
    ...(slugFormatError ? { slug: slugFormatError } : {}),
    ...(slugTaken ? { slug: "slug_taken" } : {}),
  };

  const set = (field: keyof typeof values, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const local: FieldErrors = {};
    if (values.nombre.trim().length < 2) local.nombre = "required_too_small";
    if (problem) local.slug = `slug_${problem}`;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) local.email = "invalid_format";
    if (values.password.length < PASSWORD_MIN_LENGTH) local.password = "password_too_short";
    setErrors(local);
    if (Object.keys(local).length > 0 || slugTaken || slugChecking || !slugAvailable) return;
    registro.mutate({
      nombre: values.nombre.trim(),
      slug,
      email: values.email.trim(),
      password: values.password,
      ...(values.cuit.trim() ? { cuit: values.cuit.trim() } : {}),
    });
  };

  return (
    <AuthLayout title={t("registro.title")} subtitle={t("registro.subtitle")}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {registro.isError && <Alert>{errorMessage(t, registro.error)}</Alert>}
        <Field label={t("fields.businessName")} error={fieldMessage(t, "nombre", allErrors.nombre)}>
          {(props) => (
            <Input
              {...props}
              autoComplete="organization"
              value={values.nombre}
              onChange={(event) => {
                const nombre = event.target.value;
                setValues((current) => ({
                  ...current,
                  nombre,
                  slug: slugEdited ? current.slug : slugify(nombre),
                }));
              }}
            />
          )}
        </Field>
        <Field
          label={t("fields.slug")}
          hint={
            slugChecking
              ? t("registro.slugChecking")
              : slugAvailable
                ? t("registro.slugAvailable")
                : t("registro.slugHint")
          }
          error={
            fieldMessage(t, "slug", allErrors.slug) ??
            (slugTaken ? t("registro.slugTaken") : undefined)
          }
        >
          {(props) => (
            <div className="flex">
              <span className="flex shrink-0 items-center rounded-l-xl border border-r-0 border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-500">
                https://
              </span>
              <input
                {...props}
                value={values.slug}
                onChange={(event) => {
                  setSlugEdited(true);
                  set("slug", slugify(event.target.value));
                }}
                autoComplete="off"
                spellCheck={false}
                className="block h-11 min-w-0 flex-1 rounded-none border border-zinc-200 bg-white px-3 font-mono text-[13px] text-zinc-900 shadow-xs outline-none placeholder:text-zinc-400 focus-visible:border-brand-500 focus-visible:ring-3 focus-visible:ring-brand-500/15 aria-invalid:border-red-400"
              />
              <span
                title={`https://${slug || "..."}.${apexHost}/admin?onboarding=1`}
                className="flex max-w-[45%] shrink-0 items-center truncate rounded-r-xl border border-l-0 border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-500"
              >
                .{apexHost}/admin
              </span>
            </div>
          )}
        </Field>
        <Field label={t("fields.email")} error={fieldMessage(t, "email", allErrors.email)}>
          {(props) => (
            <Input
              {...props}
              type="email"
              autoComplete="email"
              value={values.email}
              onChange={(event) => set("email", event.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("fields.password")}
          hint={t("fields.passwordHint")}
          error={fieldMessage(t, "password", allErrors.password)}
        >
          {(props) => (
            <PasswordInput
              {...props}
              autoComplete="new-password"
              value={values.password}
              onChange={(event) => set("password", event.target.value)}
            />
          )}
        </Field>
        <Field label={t("registro.cuit")} optional error={fieldMessage(t, "cuit", allErrors.cuit)}>
          {(props) => (
            <Input
              {...props}
              inputMode="numeric"
              autoComplete="off"
              placeholder="20-12345678-9"
              value={values.cuit}
              onChange={(event) => set("cuit", event.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          loading={registro.isPending}
          disabled={slugChecking || slugTaken || !slugAvailable}
          className="w-full"
        >
          {t("registro.submit")}
        </Button>
        <p className="text-center text-xs text-zinc-500">{t("registro.trialNote")}</p>
        <p className="text-center text-xs text-zinc-500">
          {t("registro.haveAccount")}{" "}
          <Link to="/login" className="font-medium text-brand-700 hover:text-brand-800">
            {t("registro.loginLink")}
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
