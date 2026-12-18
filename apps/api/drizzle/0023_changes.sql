CREATE TYPE "public"."change_level" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."change_outcome" AS ENUM('successful', 'with_issues', 'backed_out');--> statement-breakpoint
CREATE TYPE "public"."change_status" AS ENUM('new', 'assess', 'authorize', 'scheduled', 'implement', 'review', 'closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."change_type" AS ENUM('standard', 'normal', 'emergency');--> statement-breakpoint
CREATE TABLE "blackout_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_problems" (
	"change_id" uuid NOT NULL,
	"problem_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_problems_change_id_problem_id_pk" PRIMARY KEY("change_id","problem_id")
);
--> statement-breakpoint
CREATE TABLE "change_settings" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"board_group_id" uuid,
	"board_approvals" integer,
	"emergency_group_id" uuid,
	"emergency_approvals" integer DEFAULT 1,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"risk" "change_level" DEFAULT 'low' NOT NULL,
	"impact" "change_level" DEFAULT 'low' NOT NULL,
	"services" text[] DEFAULT '{}' NOT NULL,
	"implementation_plan" text DEFAULT '' NOT NULL,
	"backout_plan" text DEFAULT '' NOT NULL,
	"test_plan" text DEFAULT '' NOT NULL,
	"assigned_group_id" uuid,
	"approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_tickets" (
	"change_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_tickets_change_id_ticket_id_pk" PRIMARY KEY("change_id","ticket_id")
);
--> statement-breakpoint
CREATE TABLE "changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"number" text NOT NULL,
	"type" "change_type" NOT NULL,
	"status" "change_status" DEFAULT 'new' NOT NULL,
	"risk" "change_level" DEFAULT 'low' NOT NULL,
	"impact" "change_level" DEFAULT 'low' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"implementation_plan" text DEFAULT '' NOT NULL,
	"backout_plan" text DEFAULT '' NOT NULL,
	"test_plan" text DEFAULT '' NOT NULL,
	"services" text[] DEFAULT '{}' NOT NULL,
	"planned_start" timestamp with time zone,
	"planned_end" timestamp with time zone,
	"override_reason" text,
	"template_id" uuid,
	"assigned_group_id" uuid,
	"assignee_id" uuid,
	"created_by_id" uuid NOT NULL,
	"outcome" "change_outcome",
	"close_note" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approvals" ALTER COLUMN "ticket_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "change_id" uuid;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "change_counter" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "blackout_windows" ADD CONSTRAINT "blackout_windows_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_problems" ADD CONSTRAINT "change_problems_change_id_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."changes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_problems" ADD CONSTRAINT "change_problems_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_settings" ADD CONSTRAINT "change_settings_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_settings" ADD CONSTRAINT "change_settings_board_group_id_groups_id_fk" FOREIGN KEY ("board_group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_settings" ADD CONSTRAINT "change_settings_emergency_group_id_groups_id_fk" FOREIGN KEY ("emergency_group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_templates" ADD CONSTRAINT "change_templates_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_templates" ADD CONSTRAINT "change_templates_assigned_group_id_groups_id_fk" FOREIGN KEY ("assigned_group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_tickets" ADD CONSTRAINT "change_tickets_change_id_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."changes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_tickets" ADD CONSTRAINT "change_tickets_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_template_id_change_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."change_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_assigned_group_id_groups_id_fk" FOREIGN KEY ("assigned_group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changes" ADD CONSTRAINT "changes_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "blackout_windows_org_id_ends_at_index" ON "blackout_windows" USING btree ("org_id","ends_at");--> statement-breakpoint
CREATE INDEX "change_problems_problem_id_index" ON "change_problems" USING btree ("problem_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_templates_org_name_uq" ON "change_templates" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE INDEX "change_tickets_ticket_id_index" ON "change_tickets" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "changes_org_number_uq" ON "changes" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "changes_org_id_status_index" ON "changes" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "changes_org_id_planned_start_index" ON "changes" USING btree ("org_id","planned_start");--> statement-breakpoint
CREATE INDEX "changes_assigned_group_id_status_index" ON "changes" USING btree ("assigned_group_id","status");--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_change_id_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."changes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_change_id_index" ON "approvals" USING btree ("change_id");--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_one_subject" CHECK (num_nonnulls("approvals"."ticket_id", "approvals"."change_id") = 1);--> statement-breakpoint
-- Workspaces that already have access rules get the change defaults (new ones get them from access-defaults.ts).
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "description")
SELECT o."id", v.t, v.op::"acl_operation", ARRAY['agent','manager','admin']::"role"[], v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('changes', 'read', 'The desk sees every change and the change calendar.'),
  ('changes', 'create', 'The desk raises changes.'),
  ('changes', 'write', 'The desk plans and carries out changes. Their boards approve them.')
) AS v(t, op, d);
