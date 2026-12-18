CREATE TABLE "ticket_affected" (
	"ticket_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"added_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_affected_ticket_id_user_id_pk" PRIMARY KEY("ticket_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ticket_merges" (
	"duplicate_id" uuid PRIMARY KEY NOT NULL,
	"survivor_id" uuid NOT NULL,
	"merged_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_merges_not_itself" CHECK ("ticket_merges"."duplicate_id" <> "ticket_merges"."survivor_id")
);
--> statement-breakpoint
ALTER TABLE "ticket_comments" ADD COLUMN "merged_from_id" uuid;--> statement-breakpoint
ALTER TABLE "ticket_affected" ADD CONSTRAINT "ticket_affected_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_affected" ADD CONSTRAINT "ticket_affected_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_affected" ADD CONSTRAINT "ticket_affected_added_by_id_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_merges" ADD CONSTRAINT "ticket_merges_duplicate_id_tickets_id_fk" FOREIGN KEY ("duplicate_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_merges" ADD CONSTRAINT "ticket_merges_survivor_id_tickets_id_fk" FOREIGN KEY ("survivor_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_merges" ADD CONSTRAINT "ticket_merges_merged_by_id_users_id_fk" FOREIGN KEY ("merged_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_affected_user_idx" ON "ticket_affected" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ticket_merges_survivor_idx" ON "ticket_merges" USING btree ("survivor_id");--> statement-breakpoint
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_merged_from_id_tickets_id_fk" FOREIGN KEY ("merged_from_id") REFERENCES "public"."tickets"("id") ON DELETE set null ON UPDATE no action;