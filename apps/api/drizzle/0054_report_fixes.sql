DROP INDEX "kb_articles_search_index";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "triage" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "groups" SET "triage" = true WHERE "name" = 'Service Desk';--> statement-breakpoint
CREATE UNIQUE INDEX "groups_org_triage_uq" ON "groups" USING btree ("org_id") WHERE "groups"."triage";--> statement-breakpoint
CREATE INDEX "kb_articles_search_index" ON "kb_articles" USING gin ((setweight(to_tsvector('english', "title" || ' ' || regexp_replace("title", '([[:alnum:]])-(?=[[:alnum:]])', '\1', 'g')), 'A') || setweight(to_tsvector('english', "body" || ' ' || regexp_replace("body", '([[:alnum:]])-(?=[[:alnum:]])', '\1', 'g')), 'B')));