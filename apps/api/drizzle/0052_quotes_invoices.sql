CREATE TABLE "invoice_series" (
	"org_id" uuid NOT NULL,
	"series" text NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "invoice_series_org_id_series_pk" PRIMARY KEY("org_id","series")
);
--> statement-breakpoint
CREATE TABLE "sales_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"title" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid,
	"deal_id" uuid,
	"quote_id" uuid,
	"owner_id" uuid,
	"customer" jsonb NOT NULL,
	"seller" jsonb,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"currency" text NOT NULL,
	"subtotal" numeric(16, 2) DEFAULT '0' NOT NULL,
	"tax" numeric(16, 2) DEFAULT '0' NOT NULL,
	"total" numeric(16, 2) DEFAULT '0' NOT NULL,
	"paid" numeric(16, 2) DEFAULT '0' NOT NULL,
	"issued_on" date,
	"due_on" date,
	"terms" text DEFAULT '' NOT NULL,
	"cancel_reason" text DEFAULT '' NOT NULL,
	"emailed_at" timestamp with time zone,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"paid_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"created_by_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "quote_counter" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "organisations" ADD COLUMN "billing" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_series" ADD CONSTRAINT "invoice_series_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_quote_id_sales_documents_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."sales_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_document_id_sales_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."sales_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_documents_number_uq" ON "sales_documents" USING btree ("org_id","kind","number");--> statement-breakpoint
CREATE INDEX "sales_documents_org_id_kind_status_index" ON "sales_documents" USING btree ("org_id","kind","status");--> statement-breakpoint
CREATE INDEX "sales_documents_company_id_index" ON "sales_documents" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "sales_documents_deal_id_index" ON "sales_documents" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "sales_documents_quote_id_index" ON "sales_documents" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "sales_payments_document_id_index" ON "sales_payments" USING btree ("document_id");--> statement-breakpoint
-- Checked at the end of a transaction, so a clone can load a quote and its invoices in any order.
ALTER TABLE "sales_documents" ALTER CONSTRAINT "sales_documents_quote_id_sales_documents_id_fk" DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
-- What new workspaces get from BILLING_RULES in access-defaults.ts, for those already here.
INSERT INTO "acl_rules" ("org_id", "table", "operation", "roles", "condition", "description")
SELECT o."id", v.t, v.op::"acl_operation", v.r::"role"[], v.c::"acl_condition", v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('quotes', 'read', '{sales}', 'owned_by_me', 'Sales people see the quotes they own.'),
  ('quotes', 'write', '{sales}', 'owned_by_me', 'Sales people change and send the quotes they own.'),
  ('quotes', 'create', '{sales}', 'all', 'Sales people make quotes.'),
  ('invoices', 'read', '{sales}', 'owned_by_me', 'Sales people see the invoices for their own deals.'),
  ('quotes', 'read', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
  ('quotes', 'create', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
  ('quotes', 'write', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
  ('invoices', 'read', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
  ('invoices', 'create', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
  ('invoices', 'write', '{sales_manager,manager,admin}', 'all', 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.')
) AS v(t, op, r, c, d);
