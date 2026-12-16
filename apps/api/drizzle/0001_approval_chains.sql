ALTER TYPE "public"."approval_state" ADD VALUE 'skipped';--> statement-breakpoint
CREATE TABLE "catalog_item_approvers" (
	"catalog_item_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "catalog_item_approvers_catalog_item_id_step_pk" PRIMARY KEY("catalog_item_id","step")
);
--> statement-breakpoint
ALTER TABLE "catalog_items" DROP CONSTRAINT "catalog_items_approver_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "step" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_item_approvers" ADD CONSTRAINT "catalog_item_approvers_catalog_item_id_catalog_items_id_fk" FOREIGN KEY ("catalog_item_id") REFERENCES "public"."catalog_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_item_approvers" ADD CONSTRAINT "catalog_item_approvers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_items" DROP COLUMN "approver_id";