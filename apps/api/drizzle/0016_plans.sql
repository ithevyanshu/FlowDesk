CREATE TYPE "public"."org_plan" AS ENUM('free', 'standard', 'business', 'enterprise');--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "plan" "org_plan" DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "rate_limits" jsonb DEFAULT '{}'::jsonb NOT NULL;