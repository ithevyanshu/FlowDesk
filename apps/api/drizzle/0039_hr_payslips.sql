ALTER TABLE "hr_documents" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "hr_settings" ADD COLUMN "absences_unpaid" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "hr_documents_org_id_period_index" ON "hr_documents" USING btree ("org_id","period");