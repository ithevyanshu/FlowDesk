CREATE TABLE "rule_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"record" text NOT NULL,
	"result" text NOT NULL,
	"ok" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_matches" ADD COLUMN "acted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_rules" ADD COLUMN "actions" jsonb DEFAULT '{"groupId":null,"assigneeId":null,"priority":null,"status":null,"statusNote":"","fields":[],"subtask":null,"note":""}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_rules" ADD COLUMN "run_as_id" uuid;--> statement-breakpoint
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_rule_id_notification_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."notification_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rule_runs_rule_id_created_at_index" ON "rule_runs" USING btree ("rule_id","created_at");--> statement-breakpoint
CREATE INDEX "rule_runs_rule_id_record_id_index" ON "rule_runs" USING btree ("rule_id","record_id");--> statement-breakpoint
CREATE INDEX "rule_runs_created_at_index" ON "rule_runs" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_run_as_id_users_id_fk" FOREIGN KEY ("run_as_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;