ALTER TABLE "payment_connections" ADD COLUMN "external_pos_id" text;--> statement-breakpoint
ALTER TABLE "payment_connections" ADD COLUMN "qr_enabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "online_payments" ADD COLUMN "qr_data" text;
