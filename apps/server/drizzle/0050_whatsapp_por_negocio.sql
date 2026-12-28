-- 0050_whatsapp_por_negocio.sql — Teléfono obligatorio y WhatsApp Cloud API por negocio
UPDATE "businesses"
SET "booking_form" = jsonb_set("booking_form", '{phone}', '"required"'::jsonb, true)
WHERE "booking_form"->>'phone' IS DISTINCT FROM 'required';
--> statement-breakpoint
ALTER TABLE "whatsapp_connections" ADD COLUMN "business_id" text;
--> statement-breakpoint
ALTER TABLE "whatsapp_connections" ALTER COLUMN "created_at" SET DEFAULT now();
--> statement-breakpoint
ALTER TABLE "whatsapp_connections" ALTER COLUMN "updated_at" SET DEFAULT now();
--> statement-breakpoint
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_connections_business_id_idx" ON "whatsapp_connections" USING btree ("business_id");
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD COLUMN "reason" text;
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD COLUMN "template_name" text;
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD COLUMN "language" text DEFAULT 'es_AR' NOT NULL;
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD COLUMN "message_id" text;
--> statement-breakpoint
-- El canal email se retira de campañas; lo que quedó pendiente no se envía más.
UPDATE "message_deliveries" SET "status" = 'skipped', "error" = 'channel_removed', "updated_at" = now()
WHERE "channel" = 'email' AND "status" IN ('pending', 'ready');
--> statement-breakpoint
UPDATE "message_campaigns" SET "status" = 'cancelled', "updated_at" = now()
WHERE "channel" = 'email' AND "status" IN ('draft', 'scheduled', 'sending');
--> statement-breakpoint
-- 'email' se conserva en el CHECK sólo para no romper el historial ya enviado.
ALTER TABLE "message_campaigns" DROP CONSTRAINT "message_campaigns_channel_check";
--> statement-breakpoint
ALTER TABLE "message_campaigns" ADD CONSTRAINT "message_campaigns_channel_check" CHECK ("channel" IN ('wa_me', 'whatsapp', 'email'));
--> statement-breakpoint
ALTER TABLE "message_deliveries" DROP CONSTRAINT "message_deliveries_channel_check";
--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_channel_check" CHECK ("channel" IN ('wa_me', 'whatsapp', 'email'));
--> statement-breakpoint
DO $$
BEGIN
  IF current_user = 'postgres' THEN RETURN; END IF;
  ALTER TABLE "whatsapp_connections" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "whatsapp_connections" FORCE ROW LEVEL SECURITY;
  CREATE POLICY "rls_whatsapp_connections_tenant" ON "whatsapp_connections"
    USING (coalesce(current_setting('app.business_id', true), '') = '' OR business_id IS NULL OR business_id = current_setting('app.business_id', true))
    WITH CHECK (coalesce(current_setting('app.business_id', true), '') = '' OR business_id = current_setting('app.business_id', true));
END $$;
