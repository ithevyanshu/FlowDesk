-- Workspaces. Everything already in the database becomes the first organisation's; its admin can
-- rename it under Administration, Organisation. Ticket and subtask numbers carry on where they were.
CREATE TYPE "public"."org_kind" AS ENUM('company', 'individual');--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" "org_kind" DEFAULT 'company' NOT NULL,
	"ticket_counter" integer DEFAULT 1000 NOT NULL,
	"subtask_counter" integer DEFAULT 1000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Only when there is data to adopt: a new database starts with no organisation, and the seed makes one.
INSERT INTO "organisations" ("name", "ticket_counter", "subtask_counter")
SELECT 'My organisation',
	(SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END FROM "ticket_number_seq"),
	(SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END FROM "subtask_number_seq")
WHERE EXISTS (SELECT 1 FROM "users");--> statement-breakpoint
ALTER TABLE "business_calendars" DROP CONSTRAINT "business_calendars_name_unique";--> statement-breakpoint
ALTER TABLE "catalog_items" DROP CONSTRAINT "catalog_items_name_unique";--> statement-breakpoint
ALTER TABLE "categories" DROP CONSTRAINT "categories_name_unique";--> statement-breakpoint
ALTER TABLE "groups" DROP CONSTRAINT "groups_name_unique";--> statement-breakpoint
ALTER TABLE "kb_articles" DROP CONSTRAINT "kb_articles_slug_unique";--> statement-breakpoint
ALTER TABLE "subtasks" DROP CONSTRAINT "subtasks_number_unique";--> statement-breakpoint
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_number_unique";--> statement-breakpoint
ALTER TABLE "list_layouts" DROP CONSTRAINT "list_layouts_pkey";--> statement-breakpoint
DROP INDEX "acl_rules_table_operation_index";--> statement-breakpoint
DROP INDEX "kb_articles_status_index";--> statement-breakpoint
DROP INDEX "tickets_status_index";--> statement-breakpoint
DROP INDEX "sla_policies_priority_type_uq";--> statement-breakpoint
DROP INDEX "table_fields_table_key_uq";--> statement-breakpoint
ALTER TABLE "acl_rules" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "business_calendars" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "list_layouts" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "subtasks" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "table_fields" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "org_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "org_id" uuid;--> statement-breakpoint
UPDATE "acl_rules" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "audit_log" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "business_calendars" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "catalog_items" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "categories" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "groups" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "kb_articles" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "list_layouts" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "sla_policies" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "subtasks" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "table_fields" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "tickets" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
UPDATE "users" SET "org_id" = (SELECT "id" FROM "organisations" LIMIT 1);--> statement-breakpoint
-- Rows with nothing to adopt them (a calendar or rule on a database without users) can't stay.
DELETE FROM "acl_rules" WHERE "org_id" IS NULL;--> statement-breakpoint
DELETE FROM "audit_log" WHERE "org_id" IS NULL;--> statement-breakpoint
DELETE FROM "sla_policies" WHERE "org_id" IS NULL;--> statement-breakpoint
DELETE FROM "business_calendars" WHERE "org_id" IS NULL;--> statement-breakpoint
DELETE FROM "list_layouts" WHERE "org_id" IS NULL;--> statement-breakpoint
DELETE FROM "table_fields" WHERE "org_id" IS NULL;--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "business_calendars" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_items" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_articles" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "list_layouts" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sla_policies" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "subtasks" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "table_fields" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "list_layouts" ADD CONSTRAINT "list_layouts_org_id_list_pk" PRIMARY KEY("org_id","list");--> statement-breakpoint
ALTER TABLE "acl_rules" ADD CONSTRAINT "acl_rules_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_calendars" ADD CONSTRAINT "business_calendars_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD CONSTRAINT "kb_articles_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_layouts" ADD CONSTRAINT "list_layouts_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_fields" ADD CONSTRAINT "table_fields_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acl_rules_org_id_table_operation_index" ON "acl_rules" USING btree ("org_id","table","operation");--> statement-breakpoint
CREATE UNIQUE INDEX "business_calendars_org_name_uq" ON "business_calendars" USING btree ("org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_items_org_name_uq" ON "catalog_items" USING btree ("org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_org_name_uq" ON "categories" USING btree ("org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "groups_org_name_uq" ON "groups" USING btree ("org_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "kb_articles_org_slug_uq" ON "kb_articles" USING btree ("org_id","slug");--> statement-breakpoint
CREATE INDEX "kb_articles_org_id_status_index" ON "kb_articles" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "subtasks_org_number_uq" ON "subtasks" USING btree ("org_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_org_number_uq" ON "tickets" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "tickets_org_id_status_index" ON "tickets" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "users_org_id_index" ON "users" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sla_policies_priority_type_uq" ON "sla_policies" USING btree ("org_id","priority","ticket_type") WHERE "sla_policies"."active";--> statement-breakpoint
CREATE UNIQUE INDEX "table_fields_table_key_uq" ON "table_fields" USING btree ("org_id","table","key");--> statement-breakpoint
DROP SEQUENCE "public"."subtask_number_seq";--> statement-breakpoint
DROP SEQUENCE "public"."ticket_number_seq";
