CREATE TABLE "plans" (
	"id" text PRIMARY KEY NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"precio_mensual_ars" bigint DEFAULT 0 NOT NULL,
	"max_profesionales" integer,
	"max_turnos_mes" integer,
	"dominio_propio" boolean DEFAULT false NOT NULL,
	"whatsapp_cloud" boolean DEFAULT false NOT NULL,
	"google_calendar" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	CONSTRAINT "plans_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"estado" text DEFAULT 'trial' NOT NULL,
	"trial_hasta" timestamp with time zone,
	"proximo_cobro" timestamp with time zone,
	"payment_reference" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "subscriptions_business_id_unique" UNIQUE("business_id")
);
--> statement-breakpoint
CREATE TABLE "superadmin_audit" (
	"id" text PRIMARY KEY NOT NULL,
	"actor_id" text,
	"accion" text NOT NULL,
	"target_business_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_counters" (
	"business_id" text NOT NULL,
	"periodo" text NOT NULL,
	"turnos_creados" integer DEFAULT 0 NOT NULL,
	"avisos_enviados" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "cuit" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "superadmin_audit" ADD CONSTRAINT "superadmin_audit_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "superadmin_audit_created_at_idx" ON "superadmin_audit" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "superadmin_audit_target_business_idx" ON "superadmin_audit" USING btree ("target_business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_counters_business_periodo_idx" ON "usage_counters" USING btree ("business_id","periodo");
--> statement-breakpoint
-- Seed de planes: precios en centavos ARS, valores editables de referencia (F3 cobra con Mercado Pago).
INSERT INTO "plans" ("id", "codigo", "nombre", "precio_mensual_ars", "max_profesionales", "max_turnos_mes", "dominio_propio", "whatsapp_cloud", "google_calendar", "activo") VALUES
	('00000000-0000-4000-8000-000000000001', 'trial', 'Trial', 0, 3, 50, false, false, false, true),
	('00000000-0000-4000-8000-000000000002', 'basico', 'Básico', 1750000, 3, 500, false, false, false, true),
	('00000000-0000-4000-8000-000000000003', 'pro', 'Pro', 2500000, 8, NULL, true, true, true, true),
	('00000000-0000-4000-8000-000000000004', 'enterprise', 'Enterprise', 8000000, NULL, NULL, true, true, true, true)
ON CONFLICT ("codigo") DO NOTHING;