CREATE TYPE "public"."customer_ask" AS ENUM('question', 'sales', 'meeting', 'correction');--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "customer_note" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "asked" "customer_ask";