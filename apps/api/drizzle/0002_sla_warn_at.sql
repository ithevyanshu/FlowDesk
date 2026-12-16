ALTER TABLE "ticket_slas" ADD COLUMN "warn_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "ticket_slas_warn_at_index" ON "ticket_slas" USING btree ("warn_at");