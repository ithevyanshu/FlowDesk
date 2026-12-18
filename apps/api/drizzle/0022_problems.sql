CREATE TYPE "public"."problem_status" AS ENUM('new', 'investigating', 'known_error', 'resolved', 'closed');--> statement-breakpoint
CREATE TABLE "problems" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" "problem_status" DEFAULT 'new' NOT NULL,
	"priority" "priority" NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"root_cause" text DEFAULT '' NOT NULL,
	"workaround" text DEFAULT '' NOT NULL,
	"assigned_group_id" uuid,
	"assignee_id" uuid,
	"created_by_id" uuid NOT NULL,
	"article_id" uuid,
	"resolution_note" text,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "problem_counter" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "problem_id" uuid;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_assigned_group_id_groups_id_fk" FOREIGN KEY ("assigned_group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "problems" ADD CONSTRAINT "problems_article_id_kb_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."kb_articles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "problems_org_number_uq" ON "problems" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "problems_org_id_status_index" ON "problems" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "problems_assigned_group_id_status_index" ON "problems" USING btree ("assigned_group_id","status");--> statement-breakpoint
CREATE INDEX "problems_created_at_index" ON "problems" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tickets_problem_id_index" ON "tickets" USING btree ("problem_id");--> statement-breakpoint
-- Workspaces that already have access rules get the problem defaults (new ones get them from access-defaults.ts).
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "description")
SELECT o."id", v.t, v.op::"acl_operation", ARRAY['agent','manager','admin']::"role"[], v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('problems', 'read', 'The desk sees every problem.'),
  ('problems', 'create', 'The desk raises problems behind incidents.'),
  ('problems', 'write', 'The desk works problems and links incidents to them.')
) AS v(t, op, d);
