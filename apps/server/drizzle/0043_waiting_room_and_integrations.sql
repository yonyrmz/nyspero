-- 0043_waiting_room_and_integrations.sql — Sala de espera y WhatsApp por defecto
ALTER TABLE "appointments" ADD COLUMN "checked_in_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "attended_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "whatsapp_mode" text DEFAULT 'wa_me' NOT NULL;
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_whatsapp_mode_check" CHECK ("whatsapp_mode" IN ('wa_me', 'cloud_api'));
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_status_check" CHECK ("status" IN ('confirmed', 'cancelled', 'no_show', 'pending_payment', 'en_espera', 'en_atencion', 'completado'));
