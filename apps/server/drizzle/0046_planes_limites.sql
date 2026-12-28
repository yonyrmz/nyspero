UPDATE "plans" SET "max_turnos_mes" = 500 WHERE "codigo" = 'basico';
--> statement-breakpoint
UPDATE "plans" SET "max_profesionales" = 8, "max_turnos_mes" = NULL WHERE "codigo" = 'pro';
