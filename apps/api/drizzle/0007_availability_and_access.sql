CREATE TYPE "public"."access_level" AS ENUM('none', 'read', 'write');--> statement-breakpoint
CREATE TYPE "public"."availability" AS ENUM('available', 'busy', 'away', 'offline');--> statement-breakpoint
CREATE TABLE "table_access" (
	"table" text NOT NULL,
	"role" "role" NOT NULL,
	"level" "access_level" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "table_access_table_role_pk" PRIMARY KEY("table","role")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "availability" "availability" DEFAULT 'available' NOT NULL;