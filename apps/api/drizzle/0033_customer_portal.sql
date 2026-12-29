CREATE TYPE "public"."visibility" AS ENUM('internal', 'customers');--> statement-breakpoint
ALTER TYPE "public"."role" ADD VALUE 'customer';--> statement-breakpoint
ALTER TABLE "catalog_items" ADD COLUMN "visibility" "visibility" DEFAULT 'internal' NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "sees_company_tickets" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kb_articles" ADD COLUMN "visibility" "visibility" DEFAULT 'internal' NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "visibility" "visibility" DEFAULT 'internal' NOT NULL;--> statement-breakpoint
ALTER TABLE "status_notices" ADD COLUMN "visibility" "visibility" DEFAULT 'internal' NOT NULL;--> statement-breakpoint
-- Compared as text: a role added above can't be used as one until this transaction commits.
ALTER TABLE "users" ADD CONSTRAINT "users_customer_alone" CHECK (not ('customer' = any("users"."roles"::text[])) or cardinality("users"."roles") = 1);