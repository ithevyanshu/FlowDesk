CREATE TABLE "webhook_deliveries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"webhook_id" uuid NOT NULL,
	"audit_id" bigint NOT NULL,
	"table" text NOT NULL,
	"event" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"secret_encrypted" text NOT NULL,
	"tables" jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"failing_since" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_id_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_audit_id_audit_log_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audit_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_webhook_id_state_id_index" ON "webhook_deliveries" USING btree ("webhook_id","state","id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_audit_id_index" ON "webhook_deliveries" USING btree ("audit_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_created_at_index" ON "webhook_deliveries" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "webhooks_org_name_uq" ON "webhooks" USING btree ("org_id",lower("name"));--> statement-breakpoint
-- Every change to a record writes to audit_log, in the same transaction: from there it goes in line for the webhooks that want it.
-- Copied history keeps its old times, so a clone or a refresh tells nobody.
CREATE FUNCTION "queue_webhooks"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tbl text;
BEGIN
  IF NEW."created_at" <> now() OR NEW."action" = 'rule_ran' OR NOT EXISTS (SELECT 1 FROM "webhooks" WHERE "org_id" = NEW."org_id" AND "active") THEN
    RETURN NULL;
  END IF;
  tbl := CASE NEW."entity_type"
    WHEN 'ticket' THEN (SELECT CASE "type" WHEN 'incident' THEN 'incidents' ELSE 'requests' END FROM "tickets" WHERE "id" = NEW."entity_id")
    WHEN 'subtask' THEN 'subtasks'
    WHEN 'problem' THEN 'problems'
    WHEN 'change' THEN 'changes'
    WHEN 'asset' THEN 'assets'
    WHEN 'company' THEN 'companies'
    WHEN 'contact' THEN 'contacts'
    WHEN 'deal' THEN 'deals'
  END;
  IF tbl IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO "webhook_deliveries" ("org_id", "webhook_id", "audit_id", "table", "event")
  SELECT NEW."org_id", "id", NEW."id", tbl, ev
  FROM "webhooks", (SELECT CASE NEW."action" WHEN 'created' THEN 'created' ELSE 'updated' END AS ev) e
  WHERE "org_id" = NEW."org_id" AND "active" AND "tables" ? tbl AND "events" ? ev;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER "audit_log_webhooks" AFTER INSERT ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "queue_webhooks"();
