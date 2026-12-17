CREATE TYPE "public"."subtask_status" AS ENUM('open', 'in_progress', 'on_hold', 'complete', 'cancelled');--> statement-breakpoint
CREATE SEQUENCE "public"."subtask_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1001 CACHE 1;--> statement-breakpoint
CREATE TABLE "subtasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"status" "subtask_status" DEFAULT 'open' NOT NULL,
	"priority" "priority" NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"assigned_group_id" uuid NOT NULL,
	"assignee_id" uuid,
	"created_by_id" uuid NOT NULL,
	"on_hold_reason" text,
	"close_note" text,
	"closed_at" timestamp with time zone,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subtasks_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "table_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table" text NOT NULL,
	"key" text NOT NULL,
	"built_in" boolean DEFAULT false NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"type" text,
	"options" text[] DEFAULT '{}' NOT NULL,
	"help" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"mandatory" boolean DEFAULT false NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"states" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sla_policies" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_parent_id_tickets_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_assigned_group_id_groups_id_fk" FOREIGN KEY ("assigned_group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_fields" ADD CONSTRAINT "table_fields_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subtasks_parent_id_index" ON "subtasks" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "subtasks_assigned_group_id_status_index" ON "subtasks" USING btree ("assigned_group_id","status");--> statement-breakpoint
CREATE INDEX "subtasks_assignee_id_status_index" ON "subtasks" USING btree ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "subtasks_created_at_index" ON "subtasks" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "table_fields_table_key_uq" ON "table_fields" USING btree ("table","key");--> statement-breakpoint
-- Databases that already have access rules get the subtask defaults (a fresh one gets them from access-defaults.ts).
INSERT INTO "acl_rules" ("table", "operation", "roles", "description")
SELECT v.t, v.op::"acl_operation", ARRAY['agent','manager','admin']::"role"[], v.d
FROM (VALUES
  ('subtasks', 'read', 'The desk sees every subtask.'),
  ('subtasks', 'create', 'The desk splits incidents and requests into subtasks.'),
  ('subtasks', 'write', 'The desk works every subtask.')
) AS v(t, op, d)
WHERE EXISTS (SELECT 1 FROM "acl_rules");
