CREATE TYPE "public"."deal_stage_kind" AS ENUM('open', 'won', 'lost');--> statement-breakpoint
-- Rebuilt instead of ADD VALUE: Postgres can't use an added value before the transaction commits, and
-- every pending migration runs in one. The access rules at the end of this file need both.
ALTER TYPE "public"."acl_condition" RENAME TO "acl_condition_old";--> statement-breakpoint
CREATE TYPE "public"."acl_condition" AS ENUM('all', 'requested_by_me', 'my_groups', 'assigned_to_me', 'awaiting_my_approval', 'owned_by_me');--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "condition" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "condition" TYPE "public"."acl_condition" USING "condition"::text::"public"."acl_condition";--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "condition" SET DEFAULT 'all';--> statement-breakpoint
DROP TYPE "public"."acl_condition_old";--> statement-breakpoint
ALTER TYPE "public"."role" RENAME TO "role_old";--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('requester', 'agent', 'approver', 'manager', 'admin', 'list_editor', 'sales');--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" TYPE "public"."role"[] USING "roles"::text[]::"public"."role"[];--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" SET DEFAULT '{"requester"}';--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" TYPE "public"."role"[] USING "roles"::text[]::"public"."role"[];--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" SET DEFAULT '{}';--> statement-breakpoint
DROP TYPE "public"."role_old";--> statement-breakpoint
CREATE TABLE "deal_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"probability" integer NOT NULL,
	"kind" "deal_stage_kind" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid,
	"stage_id" uuid NOT NULL,
	"value" numeric(14, 2),
	"expected_close" date,
	"owner_id" uuid,
	"lost_reason" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"closed_at" timestamp with time zone,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "deal_counter" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "currency" text DEFAULT 'INR' NOT NULL;--> statement-breakpoint
ALTER TABLE "deal_stages" ADD CONSTRAINT "deal_stages_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_stage_id_deal_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."deal_stages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deal_stages_org_id_position_index" ON "deal_stages" USING btree ("org_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "deals_org_number_uq" ON "deals" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "deals_stage_id_index" ON "deals" USING btree ("stage_id");--> statement-breakpoint
CREATE INDEX "deals_company_id_index" ON "deals" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "deals_contact_id_index" ON "deals" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "deals_owner_id_index" ON "deals" USING btree ("owner_id");--> statement-breakpoint
-- What new workspaces get from deal-defaults.ts and access-defaults.ts, for those already here.
-- The rules let nobody in until the workspace turns the CRM on.
INSERT INTO "deal_stages" ("org_id", "name", "position", "probability", "kind")
SELECT o."id", v.n, v.p, v.c, v.k::"deal_stage_kind"
FROM "organisations" o CROSS JOIN (VALUES
  ('New', 1, 10, 'open'),
  ('Qualified', 2, 25, 'open'),
  ('Proposal', 3, 50, 'open'),
  ('Negotiation', 4, 75, 'open'),
  ('Won', 5, 100, 'won'),
  ('Lost', 6, 0, 'lost')
) AS v(n, p, c, k);--> statement-breakpoint
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "condition", "description")
SELECT o."id", v.t, v.op::"acl_operation", v.r::"role"[], v.c::"acl_condition", v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('companies', 'read', '{sales}', 'all', 'Sales people see every company, once the CRM is on.'),
  ('companies', 'create', '{sales}', 'all', 'Sales people add companies.'),
  ('companies', 'write', '{sales}', 'all', 'Sales people keep companies up to date.'),
  ('contacts', 'read', '{sales}', 'all', 'Sales people see every contact, once the CRM is on.'),
  ('contacts', 'create', '{sales}', 'all', 'Sales people add contacts.'),
  ('contacts', 'write', '{sales}', 'all', 'Sales people keep contacts up to date.'),
  ('deals', 'read', '{sales}', 'owned_by_me', 'Sales people see the deals they own.'),
  ('deals', 'read', '{manager,admin}', 'all', 'Managers see every deal, once the CRM is on.'),
  ('deals', 'create', '{sales,manager,admin}', 'all', 'Sales people and managers add deals.'),
  ('deals', 'write', '{sales}', 'owned_by_me', 'Sales people work the deals they own.'),
  ('deals', 'write', '{manager,admin}', 'all', 'Managers change any deal, and who owns it.')
) AS v(t, op, r, c, d);
