DROP INDEX "sla_policies_priority_type_uq";--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "company_id" uuid;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "company_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "company_id" uuid;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_company_id_index" ON "assets" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "tickets_company_id_created_at_index" ON "tickets" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "tickets_contact_id_index" ON "tickets" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sla_policies_priority_type_uq" ON "sla_policies" USING btree ("org_id","priority","ticket_type") WHERE "sla_policies"."active" and "sla_policies"."company_ids" = '{}';