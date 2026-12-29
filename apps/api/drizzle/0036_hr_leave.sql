CREATE TYPE "public"."leave_accrual" AS ENUM('yearly', 'monthly', 'none');--> statement-breakpoint
CREATE TYPE "public"."leave_entry_kind" AS ENUM('opening', 'accrued', 'lapsed', 'used', 'returned', 'adjusted');--> statement-breakpoint
CREATE TYPE "public"."leave_state" AS ENUM('pending', 'approved', 'declined', 'cancelled');--> statement-breakpoint
CREATE TABLE "hr_settings" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"leave_year_start" integer DEFAULT 1 NOT NULL,
	"calendar_id" uuid,
	"leave_counter" integer DEFAULT 1000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"kind" "leave_entry_kind" NOT NULL,
	"days" numeric(6, 2) NOT NULL,
	"day" date NOT NULL,
	"request_id" uuid,
	"reason" text DEFAULT '' NOT NULL,
	"key" text,
	"actor_name" text DEFAULT 'FlowDesk' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"number" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"half_start" boolean DEFAULT false NOT NULL,
	"half_end" boolean DEFAULT false NOT NULL,
	"days" numeric(6, 2) NOT NULL,
	"reason" text,
	"state" "leave_state" DEFAULT 'pending' NOT NULL,
	"note" text,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"paid" boolean DEFAULT true NOT NULL,
	"accrual" "leave_accrual" DEFAULT 'yearly' NOT NULL,
	"yearly_days" numeric(6, 2) DEFAULT 0 NOT NULL,
	"carry_forward_days" numeric(6, 2) DEFAULT 0 NOT NULL,
	"half_days" boolean DEFAULT true NOT NULL,
	"document_needed" boolean DEFAULT false NOT NULL,
	"employment_types" "employment_type"[] DEFAULT '{"permanent","fixed_term","intern"}' NOT NULL,
	"starts_on" date NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "calendar_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "stand_in_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_calendar_id_business_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."business_calendars"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_type_id_leave_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."leave_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entries" ADD CONSTRAINT "leave_entries_request_id_leave_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."leave_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_type_id_leave_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."leave_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_org_id_organisations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "leave_entries_key_uq" ON "leave_entries" USING btree ("employee_id","type_id","key");--> statement-breakpoint
CREATE INDEX "leave_entries_employee_id_day_index" ON "leave_entries" USING btree ("employee_id","day");--> statement-breakpoint
CREATE INDEX "leave_entries_request_id_index" ON "leave_entries" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_requests_org_number_uq" ON "leave_requests" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "leave_requests_employee_id_from_day_index" ON "leave_requests" USING btree ("employee_id","from_day");--> statement-breakpoint
CREATE INDEX "leave_requests_org_id_state_index" ON "leave_requests" USING btree ("org_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_types_org_name_uq" ON "leave_types" USING btree ("org_id",lower("name"));--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_calendar_id_business_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."business_calendars"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_stand_in_id_employees_id_fk" FOREIGN KEY ("stand_in_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;