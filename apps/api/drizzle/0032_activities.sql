CREATE TYPE "public"."activity_kind" AS ENUM('call', 'meeting', 'email', 'note', 'task');--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" "activity_kind" NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"deal_id" uuid,
	"company_id" uuid,
	"contact_id" uuid,
	"owner_id" uuid,
	"due_date" date,
	"done_on" date,
	"reminded_at" timestamp with time zone,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_about_something" CHECK (num_nonnulls("activities"."deal_id", "activities"."company_id", "activities"."contact_id") >= 1),
	CONSTRAINT "activities_deal_or_company" CHECK ("activities"."deal_id" is null or "activities"."company_id" is null)
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_deal_id_index" ON "activities" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "activities_company_id_index" ON "activities" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "activities_contact_id_index" ON "activities" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "activities_owner_id_due_date_index" ON "activities" USING btree ("owner_id","due_date");--> statement-breakpoint
CREATE INDEX "activities_to_remind_idx" ON "activities" USING btree ("due_date") WHERE "activities"."done_on" is null and "activities"."reminded_at" is null;