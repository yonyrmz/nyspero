CREATE TABLE "domains" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"hostname" text NOT NULL,
	"es_principal" boolean DEFAULT false NOT NULL,
	"estado" text DEFAULT 'pendiente_dns' NOT NULL,
	"ssl_status" text,
	"cf_hostname_id" text,
	"verification_record" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "domains_hostname_unique" UNIQUE("hostname")
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "activa" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "domains_business_id_idx" ON "domains" USING btree ("business_id");