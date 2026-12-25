-- 0042_rls.sql — Aislamiento multi-tenant con RLS de PostgreSQL 18 (Dokploy)
-- Aplicar con DATABASE_MIGRATE_URL (owner / nyspero_admin). El servidor abre
-- DATABASE_URL con nyspero_app (NOBYPASSRLS) y fija app.business_id con SET LOCAL
-- dentro de db.transaction (ver lib/rls.ts: withBusiness).
-- En PGlite de desarrollo el usuario es postgres: no se crean roles ni se fuerza
-- RLS allí, porque la app embebida corre con un único superuser de pruebas.
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nyspero_app') THEN
    CREATE ROLE nyspero_app NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE nyspero_app NOBYPASSRLS NOSUPERUSER;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nyspero_admin') THEN
    CREATE ROLE nyspero_admin NOLOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE nyspero_admin BYPASSRLS;
  END IF;

  GRANT nyspero_app TO nyspero_admin;
  GRANT USAGE ON SCHEMA public TO nyspero_app, nyspero_admin;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nyspero_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nyspero_admin;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nyspero_app;
END
$$;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "checkout_reference" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subscription_webhook_events" (
	"payment_reference" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscription_webhook_events_business_id_idx" ON "subscription_webhook_events" USING btree ("business_id");
--> statement-breakpoint
ALTER TABLE "subscription_webhook_events" ADD CONSTRAINT "subscription_webhook_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_api_keys_tenant" ON "api_keys"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "appointments" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "appointments" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_appointments_tenant" ON "appointments"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "automations" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "automations" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_automations_tenant" ON "automations"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "booking_links" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "booking_links" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_booking_links_tenant" ON "booking_links"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "business_images" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "business_images" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_business_images_tenant" ON "business_images"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "business_members" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "business_members" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_business_members_tenant" ON "business_members"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "calendar_targets" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "calendar_targets" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_calendar_targets_tenant" ON "calendar_targets"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "cash_movements" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "cash_movements" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_cash_movements_tenant" ON "cash_movements"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "closures" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "closures" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_closures_tenant" ON "closures"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_customers_tenant" ON "customers"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "deposits" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "deposits" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_deposits_tenant" ON "deposits"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "domains" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "domains" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_domains_tenant" ON "domains"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "gift_cards" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "gift_cards" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_gift_cards_tenant" ON "gift_cards"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "holiday_overrides" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "holiday_overrides" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_holiday_overrides_tenant" ON "holiday_overrides"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_invitations_tenant" ON "invitations"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "locations" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "locations" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_locations_tenant" ON "locations"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_notifications_tenant" ON "notifications"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "online_payments" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "online_payments" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_online_payments_tenant" ON "online_payments"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "payment_connections" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "payment_connections" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_payment_connections_tenant" ON "payment_connections"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "product_attributes" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "product_attributes" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_product_attributes_tenant" ON "product_attributes"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "products" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_products_tenant" ON "products"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "resources" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "resources" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_resources_tenant" ON "resources"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "sales" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "sales" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_sales_tenant" ON "sales"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "services" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "services" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_services_tenant" ON "services"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "stock_movements" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_stock_movements_tenant" ON "stock_movements"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_subscriptions_tenant" ON "subscriptions"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "surveys" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "surveys" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_surveys_tenant" ON "surveys"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "usage_counters" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "usage_counters" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_usage_counters_tenant" ON "usage_counters"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "weekly_hours" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "weekly_hours" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_weekly_hours_tenant" ON "weekly_hours"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "subscription_webhook_events" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "subscription_webhook_events" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_subscription_webhook_events_tenant" ON "subscription_webhook_events"
    USING (business_id = current_setting('app.business_id', true))
    WITH CHECK (business_id = current_setting('app.business_id', true));
END
$$;
