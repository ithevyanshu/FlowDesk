CREATE TYPE "public"."asset_relation" AS ENUM('depends_on', 'runs_on', 'connects_to');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('in_use', 'in_stock', 'retired');--> statement-breakpoint
CREATE TABLE "asset_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"ticket_id" uuid,
	"change_id" uuid,
	"problem_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_links_one_record" CHECK (num_nonnulls("asset_links"."ticket_id", "asset_links"."change_id", "asset_links"."problem_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "asset_relations" (
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"type" "asset_relation" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_relations_from_id_to_id_type_pk" PRIMARY KEY("from_id","to_id","type"),
	CONSTRAINT "asset_relations_not_self" CHECK ("asset_relations"."from_id" <> "asset_relations"."to_id")
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"tag" text NOT NULL,
	"name" text NOT NULL,
	"class_id" uuid NOT NULL,
	"status" "asset_status" DEFAULT 'in_use' NOT NULL,
	"serial" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"owner_id" uuid,
	"support_group_id" uuid,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "asset_counter" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_classes" ADD CONSTRAINT "asset_classes_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_change_id_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."changes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_links" ADD CONSTRAINT "asset_links_problem_id_problems_id_fk" FOREIGN KEY ("problem_id") REFERENCES "public"."problems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_relations" ADD CONSTRAINT "asset_relations_from_id_assets_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_relations" ADD CONSTRAINT "asset_relations_to_id_assets_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_class_id_asset_classes_id_fk" FOREIGN KEY ("class_id") REFERENCES "public"."asset_classes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_support_group_id_groups_id_fk" FOREIGN KEY ("support_group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_classes_org_name_uq" ON "asset_classes" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "asset_links_ticket_uq" ON "asset_links" USING btree ("ticket_id","asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_links_change_uq" ON "asset_links" USING btree ("change_id","asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_links_problem_uq" ON "asset_links" USING btree ("problem_id","asset_id");--> statement-breakpoint
CREATE INDEX "asset_links_asset_id_index" ON "asset_links" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "asset_relations_to_id_index" ON "asset_relations" USING btree ("to_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_org_tag_uq" ON "assets" USING btree ("org_id",lower("tag"));--> statement-breakpoint
CREATE INDEX "assets_org_id_status_index" ON "assets" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "assets_class_id_index" ON "assets" USING btree ("class_id");--> statement-breakpoint
CREATE INDEX "assets_owner_id_index" ON "assets" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "assets_support_group_id_index" ON "assets" USING btree ("support_group_id");--> statement-breakpoint
-- Workspaces that already have access rules get the asset defaults (new ones get them from access-defaults.ts).
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "description")
SELECT o."id", v.t, v.op::"acl_operation", ARRAY['agent','manager','admin']::"role"[], v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('assets', 'read', 'The desk sees every asset and what depends on it.'),
  ('assets', 'create', 'The desk adds assets.'),
  ('assets', 'write', 'The desk keeps assets and their relationships up to date.')
) AS v(t, op, d);--> statement-breakpoint
-- And the starter classes (new workspaces get them from starter-classes.ts).
INSERT INTO "asset_classes" ("org_id", "name", "fields")
SELECT o."id", v.n, v.f::jsonb
FROM "organisations" o CROSS JOIN (VALUES
  ('Laptop', '[{"key":"model","label":"Model","type":"text"},{"key":"operating_system","label":"Operating system","type":"text"},{"key":"warranty_ends","label":"Warranty ends","type":"date"}]'),
  ('Server', '[{"key":"host_name","label":"Host name","type":"text"},{"key":"ip_address","label":"IP address","type":"text"},{"key":"operating_system","label":"Operating system","type":"text"}]'),
  ('Application', '[{"key":"version","label":"Version","type":"text"},{"key":"vendor","label":"Vendor","type":"text"}]'),
  ('Network device', '[{"key":"model","label":"Model","type":"text"},{"key":"ip_address","label":"IP address","type":"text"}]'),
  ('Service', '[]'),
  ('Other', '[]')
) AS v(n, f);
