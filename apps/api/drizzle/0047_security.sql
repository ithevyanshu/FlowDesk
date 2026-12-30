CREATE TABLE "sign_ups" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"details" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD COLUMN "uid" integer;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD COLUMN "uid_validity" text;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "sender_check" text DEFAULT 'verified' NOT NULL;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "auth_server" text;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "two_step" text DEFAULT 'optional' NOT NULL;--> statement-breakpoint
CREATE INDEX "sign_ups_email_idx" ON "sign_ups" USING btree ("email");--> statement-breakpoint
-- Tokens no longer live for ever: the ones made to never expire get the longest life there is now.
UPDATE "api_tokens" SET "expires_at" = now() + interval '365 days' WHERE "expires_at" IS NULL AND "revoked_at" IS NULL;
