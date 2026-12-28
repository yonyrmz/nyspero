-- 0049_mensajes.sql — Mensajes a clientes (email / wa.me) y días por servicio
ALTER TABLE "customers" ADD COLUMN "opt_out_messages" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "available_weekdays" integer[];
--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "min_lead_hours" integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"channel" text NOT NULL,
	"segment" json NOT NULL,
	"message" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_channel_check" CHECK ("channel" IN ('wa_me', 'email'));
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_status_check" CHECK ("status" IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_campaigns_business_id_idx" ON "message_campaigns" USING btree ("business_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_campaigns_due_idx" ON "message_campaigns" USING btree ("status", "scheduled_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"appointment_id" text,
	"channel" text NOT NULL,
	"recipient" text NOT NULL,
	"rendered_text" text NOT NULL,
	"wa_me_url" text,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_campaign_id_message_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."message_campaigns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_channel_check" CHECK ("channel" IN ('wa_me', 'email'));
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_status_check" CHECK ("status" IN ('pending', 'ready', 'sent', 'failed', 'skipped'));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "message_deliveries_dedupe_idx" ON "message_deliveries" USING btree ("dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_deliveries_campaign_idx" ON "message_deliveries" USING btree ("campaign_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_deliveries_status_idx" ON "message_deliveries" USING btree ("status", "created_at");
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "message_campaigns" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "message_campaigns" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_message_campaigns_tenant" ON "message_campaigns"
    USING (coalesce(current_setting('app.business_id', true), '') = '' OR business_id = current_setting('app.business_id', true))
    WITH CHECK (coalesce(current_setting('app.business_id', true), '') = '' OR business_id = current_setting('app.business_id', true));
  ALTER TABLE "message_deliveries" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "message_deliveries" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_message_deliveries_tenant" ON "message_deliveries"
    USING (coalesce(current_setting('app.business_id', true), '') = '' OR business_id = current_setting('app.business_id', true))
    WITH CHECK (coalesce(current_setting('app.business_id', true), '') = '' OR business_id = current_setting('app.business_id', true));
  GRANT SELECT, INSERT, UPDATE, DELETE ON "message_campaigns", "message_deliveries" TO nyspero_app, nyspero_admin;
END $$;