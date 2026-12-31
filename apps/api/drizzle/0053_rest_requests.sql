CREATE TABLE "rest_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"method_id" uuid NOT NULL,
	"user_id" uuid,
	"rule_id" uuid,
	"record" text DEFAULT '' NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"status" integer,
	"ms" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rest_methods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"name" text NOT NULL,
	"method" text NOT NULL,
	"path" text DEFAULT '' NOT NULL,
	"query" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"body_type" text DEFAULT 'none' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rest_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"url" text NOT NULL,
	"auth" text DEFAULT 'none' NOT NULL,
	"auth_name" text DEFAULT '' NOT NULL,
	"secret_encrypted" text,
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rest_calls" ADD CONSTRAINT "rest_calls_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_calls" ADD CONSTRAINT "rest_calls_method_id_rest_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."rest_methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_calls" ADD CONSTRAINT "rest_calls_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_calls" ADD CONSTRAINT "rest_calls_rule_id_notification_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."notification_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_methods" ADD CONSTRAINT "rest_methods_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_methods" ADD CONSTRAINT "rest_methods_request_id_rest_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."rest_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rest_requests" ADD CONSTRAINT "rest_requests_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rest_calls_method_id_id_index" ON "rest_calls" USING btree ("method_id","id");--> statement-breakpoint
CREATE INDEX "rest_calls_state_index" ON "rest_calls" USING btree ("state");--> statement-breakpoint
CREATE INDEX "rest_calls_created_at_index" ON "rest_calls" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rest_methods_name_uq" ON "rest_methods" USING btree ("request_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "rest_requests_org_name_uq" ON "rest_requests" USING btree ("org_id",lower("name"));