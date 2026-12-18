CREATE TYPE "public"."service_status" AS ENUM('operational', 'degraded', 'partial_outage', 'major_outage');--> statement-breakpoint
CREATE TABLE "notice_services" (
	"notice_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"status" "service_status" NOT NULL,
	"peak" "service_status" NOT NULL,
	CONSTRAINT "notice_services_notice_id_service_id_pk" PRIMARY KEY("notice_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "notice_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notice_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_subscriptions" (
	"service_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_subscriptions_service_id_user_id_pk" PRIMARY KEY("service_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"title" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"ticket_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notice_services" ADD CONSTRAINT "notice_services_notice_id_status_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."status_notices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_services" ADD CONSTRAINT "notice_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_updates" ADD CONSTRAINT "notice_updates_notice_id_status_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."status_notices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_updates" ADD CONSTRAINT "notice_updates_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_subscriptions" ADD CONSTRAINT "service_subscriptions_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_subscriptions" ADD CONSTRAINT "service_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_notices" ADD CONSTRAINT "status_notices_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_notices" ADD CONSTRAINT "status_notices_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_notices" ADD CONSTRAINT "status_notices_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notice_services_service_id_index" ON "notice_services" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "notice_updates_notice_id_created_at_index" ON "notice_updates" USING btree ("notice_id","created_at");--> statement-breakpoint
CREATE INDEX "service_subscriptions_user_id_index" ON "service_subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "services_org_name_uq" ON "services" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE INDEX "status_notices_org_id_resolved_at_index" ON "status_notices" USING btree ("org_id","resolved_at");--> statement-breakpoint
CREATE INDEX "status_notices_ticket_id_index" ON "status_notices" USING btree ("ticket_id");--> statement-breakpoint
-- Workspaces that already have access rules get the status page's defaults (new ones get them from access-defaults.ts).
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "description")
SELECT o."id", v.t, v.op::"acl_operation", v.r::"role"[], v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('services', 'read', '{requester,approver,agent,manager,admin}', 'Everyone sees the status page.'),
  ('services', 'create', '{admin}', 'Admins add services to the status page.'),
  ('services', 'write', '{admin}', 'Admins change services.'),
  ('status_notices', 'read', '{requester,approver,agent,manager,admin}', 'Everyone reads status notices.'),
  ('status_notices', 'create', '{agent,manager,admin}', 'The desk posts status notices.'),
  ('status_notices', 'write', '{agent,manager,admin}', 'The desk updates and resolves status notices.')
) AS v(t, op, r, d);
