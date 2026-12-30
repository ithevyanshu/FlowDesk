-- Rebuilt instead of ADD VALUE: Postgres can't use an added value before the transaction commits, and
-- the access rules at the end of this file need the new roles.
ALTER TYPE "public"."role" RENAME TO "role_old";--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('requester', 'agent', 'approver', 'manager', 'admin', 'list_editor', 'sales', 'customer', 'hr', 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin', 'sales_manager');--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" TYPE "public"."role"[] USING "roles"::text[]::"public"."role"[];--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" SET DEFAULT '{"requester"}';--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" TYPE "public"."role"[] USING "roles"::text[]::"public"."role"[];--> statement-breakpoint
ALTER TABLE "acl_rules" ALTER COLUMN "roles" SET DEFAULT '{}';--> statement-breakpoint
ALTER TABLE "menu_sections" ALTER COLUMN "roles" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "menu_sections" ALTER COLUMN "roles" TYPE "public"."role"[] USING "roles"::text[]::"public"."role"[];--> statement-breakpoint
ALTER TABLE "menu_sections" ALTER COLUMN "roles" SET DEFAULT '{}';--> statement-breakpoint
DROP TYPE "public"."role_old";--> statement-breakpoint
-- Agents work tickets; problems, changes and assets take a role of their own, or manager or admin.
-- Only the rules nobody changed: one an admin edited stays as they left it.
UPDATE "acl_rules" r SET "roles" = '{manager,admin}', "description" = v.new, "updated_at" = now()
FROM (VALUES
  ('problems', 'read', 'The desk sees every problem.', 'Managers see every problem.'),
  ('problems', 'create', 'The desk raises problems behind incidents.', 'Managers raise problems behind incidents.'),
  ('problems', 'write', 'The desk works problems and links incidents to them.', 'Managers work problems and link incidents to them.'),
  ('changes', 'read', 'The desk sees every change and the change calendar.', 'Managers see every change and the change calendar.'),
  ('changes', 'create', 'The desk raises changes.', 'Managers raise changes.'),
  ('changes', 'write', 'The desk plans and carries out changes. Their boards approve them.', 'Managers plan and carry out changes. Their boards approve them.'),
  ('assets', 'read', 'The desk sees every asset and what depends on it.', 'Managers see every asset and what depends on it.'),
  ('assets', 'create', 'The desk adds assets.', 'Managers add assets.'),
  ('assets', 'write', 'The desk keeps assets and their relationships up to date.', 'Managers keep assets and their relationships up to date.')
) AS v(t, op, old, new)
WHERE r."table" = v.t AND r."operation"::text = v.op AND r."description" = v.old AND r."field" IS NULL AND r."condition" = 'all'
  AND r."roles" @> '{agent,manager,admin}' AND r."roles" <@ '{agent,manager,admin}';--> statement-breakpoint
-- What new workspaces get from MODULE_RULES in access-defaults.ts, for those already here.
INSERT INTO "acl_rules" ("org_id", "table", "operation", "field", "roles", "description")
SELECT o."id", v.t, v.op::"acl_operation", v.f, v.r::"role"[], v.d
FROM "organisations" o CROSS JOIN (VALUES
  ('knowledge', 'read', null, '{viewer,problem_manager,change_manager,asset_manager,knowledge_editor,desk_setup,people_admin}', 'People with a module role read help articles and the status page, like everyone else.'),
  ('services', 'read', null, '{viewer,problem_manager,change_manager,asset_manager,knowledge_editor,desk_setup,people_admin}', 'People with a module role read help articles and the status page, like everyone else.'),
  ('status_notices', 'read', null, '{viewer,problem_manager,change_manager,asset_manager,knowledge_editor,desk_setup,people_admin}', 'People with a module role read help articles and the status page, like everyone else.'),
  ('incidents', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('requests', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('subtasks', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('problems', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('changes', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('assets', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('companies', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('contacts', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('users', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('groups', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('reports', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('slas', 'read', null, '{viewer}', 'Viewers read every desk module and change nothing.'),
  ('incidents', 'read', 'work_notes', '{viewer,problem_manager}', 'Viewers and problem managers read work notes.'),
  ('requests', 'read', 'work_notes', '{viewer,problem_manager}', 'Viewers and problem managers read work notes.'),
  ('problems', 'read', null, '{problem_manager}', 'Problem managers work every problem.'),
  ('problems', 'create', null, '{problem_manager}', 'Problem managers work every problem.'),
  ('problems', 'write', null, '{problem_manager}', 'Problem managers work every problem.'),
  ('incidents', 'read', null, '{problem_manager}', 'Problem managers read incidents, to find and link those behind a problem.'),
  ('changes', 'read', null, '{change_manager}', 'Change managers plan and carry out changes, and set up how they run.'),
  ('changes', 'create', null, '{change_manager}', 'Change managers plan and carry out changes, and set up how they run.'),
  ('changes', 'write', null, '{change_manager}', 'Change managers plan and carry out changes, and set up how they run.'),
  ('assets', 'read', null, '{asset_manager}', 'Asset managers keep assets and their classes.'),
  ('assets', 'create', null, '{asset_manager}', 'Asset managers keep assets and their classes.'),
  ('assets', 'write', null, '{asset_manager}', 'Asset managers keep assets and their classes.'),
  ('users', 'read', null, '{problem_manager,change_manager,asset_manager}', 'They choose who a record belongs to.'),
  ('groups', 'read', null, '{problem_manager,change_manager,asset_manager}', 'They choose who a record belongs to.'),
  ('assets', 'read', null, '{change_manager}', 'Change managers see the assets a change is about.'),
  ('knowledge', 'create', null, '{knowledge_editor}', 'Knowledge editors write, publish and archive articles.'),
  ('knowledge', 'write', null, '{knowledge_editor}', 'Knowledge editors write, publish and archive articles.'),
  ('categories', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('categories', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('catalog', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('catalog', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('groups', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('groups', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('slas', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('slas', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('services', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('services', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('status_notices', 'create', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('status_notices', 'write', null, '{desk_setup}', 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ('groups', 'read', null, '{desk_setup}', 'Desk setup sees the groups, SLAs and people it sets up.'),
  ('slas', 'read', null, '{desk_setup}', 'Desk setup sees the groups, SLAs and people it sets up.'),
  ('users', 'read', null, '{desk_setup}', 'Desk setup sees the groups, SLAs and people it sets up.'),
  ('users', 'read', null, '{people_admin}', 'People admins add and change people, except admins and HR (fixed in FlowDesk).'),
  ('users', 'create', null, '{people_admin}', 'People admins add and change people, except admins and HR (fixed in FlowDesk).'),
  ('users', 'write', null, '{people_admin}', 'People admins add and change people, except admins and HR (fixed in FlowDesk).'),
  ('users', 'write', 'roles', '{people_admin}', 'People admins give roles, except Admin and HR (fixed in FlowDesk).'),
  ('groups', 'read', null, '{people_admin}', 'People admins see who is in which group.'),
  ('companies', 'read', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('companies', 'create', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('companies', 'write', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('contacts', 'read', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('contacts', 'create', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('contacts', 'write', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('deals', 'read', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('deals', 'create', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
  ('deals', 'write', null, '{sales_manager}', 'Sales managers work every deal, and its company and contacts, once the CRM is on.')
) AS v(t, op, f, r, d);
