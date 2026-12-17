CREATE TABLE "config_current" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"set_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "config_set_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"set_id" uuid NOT NULL,
	"table" text NOT NULL,
	"row_id" text NOT NULL,
	"op" text NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"data" jsonb,
	"hash" text NOT NULL,
	"actor_name" text DEFAULT '' NOT NULL,
	"reason" text,
	"choice" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "config_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'in_progress' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"source_instance" uuid,
	"source_name" text,
	"signed" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"committed_at" timestamp with time zone,
	"committed_by_id" uuid,
	"commit_log" jsonb
);
--> statement-breakpoint
CREATE TABLE "instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfer_links" (
	"org_id" uuid NOT NULL,
	"table" text NOT NULL,
	"source_instance" uuid NOT NULL,
	"source_id" text NOT NULL,
	"target_id" text NOT NULL,
	"last_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_links_org_id_table_source_instance_source_id_pk" PRIMARY KEY("org_id","table","source_instance","source_id")
);
--> statement-breakpoint
ALTER TABLE "config_current" ADD CONSTRAINT "config_current_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_current" ADD CONSTRAINT "config_current_set_id_config_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."config_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_set_entries" ADD CONSTRAINT "config_set_entries_set_id_config_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."config_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_sets" ADD CONSTRAINT "config_sets_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_sets" ADD CONSTRAINT "config_sets_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_sets" ADD CONSTRAINT "config_sets_committed_by_id_users_id_fk" FOREIGN KEY ("committed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_links" ADD CONSTRAINT "transfer_links_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "config_set_entries_row_uq" ON "config_set_entries" USING btree ("set_id","table","row_id");--> statement-breakpoint
CREATE INDEX "config_sets_org_idx" ON "config_sets" USING btree ("org_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "config_sets_default_uq" ON "config_sets" USING btree ("org_id") WHERE "config_sets"."is_default";