CREATE TYPE "public"."acl_condition" AS ENUM('all', 'requested_by_me', 'my_groups', 'assigned_to_me', 'awaiting_my_approval');--> statement-breakpoint
CREATE TYPE "public"."acl_operation" AS ENUM('read', 'create', 'write');--> statement-breakpoint
ALTER TYPE "public"."role" ADD VALUE 'list_editor';--> statement-breakpoint
CREATE TABLE "acl_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table" text NOT NULL,
	"operation" "acl_operation" NOT NULL,
	"field" text,
	"roles" "role"[] DEFAULT '{}' NOT NULL,
	"condition" "acl_condition" DEFAULT 'all' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "list_layouts" (
	"list" text PRIMARY KEY NOT NULL,
	"columns" text[] NOT NULL,
	"updated_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "sla_policies_priority_type_uq";--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "list_layouts" ADD CONSTRAINT "list_layouts_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acl_rules_table_operation_index" ON "acl_rules" USING btree ("table","operation");--> statement-breakpoint
CREATE UNIQUE INDEX "sla_policies_priority_type_uq" ON "sla_policies" USING btree ("priority","ticket_type") WHERE "sla_policies"."active";--> statement-breakpoint
-- Existing SLA definitions get a name from their priority and ticket type.
UPDATE "sla_policies" SET "name" = "priority" || CASE "ticket_type" WHEN 'incident' THEN ' incidents' WHEN 'service_request' THEN ' service requests' ELSE ' tickets' END WHERE "name" = '';
