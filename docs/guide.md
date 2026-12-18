# FlowDesk developer guide

How each part of FlowDesk works, feature by feature, with its endpoints and migrations. See [POA.md](../POA.md) for the plan and [requirements.md](requirements.md) for the requirements draft.

| Part | Stack |
| --- | --- |
| `apps/api` | NestJS 12 (ESM), Drizzle ORM, PostgreSQL, `@nestjs/authentication` (session cookies), `@nestjs/authorization` (policies), Zod validation |
| `apps/web` | React 19 + Vite; proxies `/api` to the API |
| Infra (local) | Docker Compose: PostgreSQL 17, Redis 7, Mailpit (test inbox at http://localhost:8025) |

## Prerequisites

- Node.js 22.12 or later (CI uses 24), pnpm 10
- Docker Desktop

## First run

```powershell
pnpm install
pnpm infra:up
Copy-Item apps/api/.env.example apps/api/.env
pnpm --filter api db:migrate
pnpm --filter api db:seed
```

Then, in two terminals:

```powershell
pnpm dev:api
```

```powershell
pnpm dev:web
```

Open http://localhost:5173 and sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` from `apps/api/.env`.

## Everyday commands

| Command | What it does |
| --- | --- |
| `pnpm --filter api db:generate --name=<change>` | Create a migration after editing `apps/api/src/database/schema.ts` |
| `pnpm --filter api db:migrate` | Apply migrations |
| `pnpm --filter api db:studio` | Browse the database |
| `pnpm --filter api test` | Unit tests |
| `pnpm --filter api test:e2e` | API tests; they create, migrate and seed their own `itsm_test` database and never touch `itsm` |
| `pnpm lint` / `pnpm build` | Lint and build both apps |

## Sign-in and roles

- Email + password; sessions are `HttpOnly` cookies stored in PostgreSQL. Cross-site writes are refused.
- Roles: `requester`, `agent`, `approver`, `manager`, `admin` (a user can have several). Every route is closed unless it declares a policy (`@Can(...)`) or is `@Public()`.
- Organisations sign up from the homepage (`POST /api/signup`): each gets its own workspace with the starter groups, SLAs, catalog and articles, and its first admin. `SIGNUP=closed` stops new workspaces. Inside a workspace, admins create users (`POST /api/users`).
- Signed-out visitors get the public site (`apps/web/src/site/`): the homepage, Self-hosting, Help, Terms and Privacy. Terms and Privacy are plain-language drafts: fill in the operator's name, address, country, contact email and providers (`OPERATOR` in `site/paths.ts`, and the marked spots in `Site.tsx`) and have a lawyer review them before going live. The homepage's screenshots in `apps/web/public/screens/` are of the sample data.
- **Adding SSO later:** `@nestjs/authentication` has a built-in OpenID Connect flow (Entra ID, Google, Okta). It creates the same session through `SignInService`, so `SessionAuth` and every policy stay unchanged. External accounts link to users through the `user_identities` table; `users.password_hash` is nullable for SSO-only accounts.

## Tickets (ITSM-5)

- `POST /api/tickets`: incidents, or service requests from a catalog item (its required fields are enforced). Numbers are `INC0001001` / `REQ0001002`. Staff may raise a ticket for another user (`requesterId`).
- `GET /api/tickets`: filters `status` (comma-separated), `type`, `priority`, `requester`/`assignee` (`me` or an id), `q` (number or title), `page`, `pageSize` (max 100); newest first.
- `GET /api/tickets/:idOrNumber`: requesters see tickets raised by or for them; agents, managers and admins see all. A ticket you can't see is a 404, so numbers can't be probed.
- `GET /api/categories`, `GET /api/catalog-items`: lookups for the forms.

## Workflow and audit trail (ITSM-6)

The rules live in `apps/api/src/tickets/workflow.ts`.

| Change | Who | Needs |
| --- | --- | --- |
| New → Assigned | Staff, by assigning a group or person (`PATCH /api/tickets/:ref`) | |
| Assigned → In progress | Staff; records first response, assigns the agent if nobody is | |
| In progress → On hold, and back | Staff | A reason to hold |
| In progress → Resolved | Staff | A resolution note |
| Resolved → Closed | The requester (auto-close after 3 days comes with background jobs) | |
| Resolved → In progress | The requester | A comment |

- `POST /api/tickets/:ref/transitions` `{ to, note }`; the detail response lists `allowedTransitions` for the caller, and `canEdit`.
- `PATCH /api/tickets/:ref` (staff, open tickets only): `priority`, `categoryId`, `assignedGroupId`, `assigneeId`.
- `GET /api/tickets/:ref/activity`: every change, who made it, and the before and after values.
- Changes are conditional on the status that was checked, so two racing changes can't both apply.
- Pending approval → Assigned / Rejected arrives with approvals (ITSM-9).

## Assignment groups and routing (ITSM-7)

Admins manage groups, their members and category routing under **Groups** (`/routing`).

- A new ticket goes to a group automatically: a request goes to its catalog item's group, and anything else goes to its category's default group. The ticket then starts as Assigned, and the activity log shows the move as a *System* action.
- Requests that need approval stay New until the approval step (ITSM-9). Tickets with no category, or a category with no group, stay New for the service desk to sort. When an agent gives a New ticket a category, it is routed the same way.
- Only members of a ticket's group can be assigned to it. If the ticket moves to a group its current assignee isn't in, it is unassigned and goes back to that group's queue. Starting work only takes the ticket for the agent if they're in its group.
- Ticket list queues for staff: *My groups*, *My groups, unassigned* and *Assigned to me*. In the API these are `group=mine|<id>` and `assignee=me|none|<id>`.
- API: `GET/POST /api/groups`, `PATCH /api/groups/:id`, `PUT/DELETE /api/groups/:id/members/:userId`, `GET /api/categories[?all=true]`, `POST/PATCH /api/categories/:id`. Every change is recorded in the audit log.

## Comments, work notes and attachments (ITSM-8)

The ticket page shows one conversation: replies, work notes and the ticket's history, oldest first.

- **Replies** are visible to everyone who can see the ticket. A requester can reply on their own tickets.
- **Work notes** are visible to agents, managers and admins only, and so are the files attached to them. To a requester, a work note's file doesn't exist (404).
- The desk's first public reply sets the ticket's **first response** time and stops its response SLA. Work notes don't count.
- Closed and rejected tickets take no new replies or notes.
- **Attachments:** up to 5 files of 10 MB each per reply or note. Allowed: images (PNG, JPEG, GIF, WebP), PDF, plain text and logs, CSV, and Word/Excel/PowerPoint (.docx, .xlsx, .pptx). The type is checked from the file's bytes, not its name, and anything else is refused with 415. A refused note leaves no file behind.
- Files are stored with `@nestjs/storage` on a private disk in `apps/api/storage/` (`STORAGE_ROOT`, git-ignored). They're downloaded through the API, which checks access first, so there are no public links. For a deployment with several instances, switch the disk to S3 or R2 in `src/storage/storage.config.ts`.
- API: `GET/POST /api/tickets/:ref/comments` (JSON, or multipart with `body`, `internal` and `files`), and `GET /api/tickets/:ref/attachments/:id`.

## Service catalog and approvals (ITSM-9)

Admins manage the catalog under **Catalog** (`/catalog`): each item's description, category, fulfilment group, default priority, the questions on its request form, and its approval chain.

- **Approval chains:** an item that needs approval has an ordered list of up to 5 approvers, who must have the Approver role. A new request goes to *Pending approval*, and the approvers decide one after another.
  - Every approver must approve. One rejection ends the request as *Rejected*; it needs a reason, and the later steps are marked as not needed.
  - When the last approver approves, the request is routed like any other: to the item's fulfilment group, else its category's group.
- **No approver, no wait:** if an item names no approvers, or none of them is still an active Approver, the request is approved automatically. The ticket's history shows this, and the Catalog page flags these items.
- **Requests keep their chain:** a request keeps the chain it was raised with, so later catalog changes don't affect requests already in flight.
- **Approvers:** they see the requests in their chain (in the ticket list as well) and have an **Approvals** inbox showing requests whose next step is theirs. Approvers decide on the ticket page.
- API: `GET /api/approvals` (inbox), `GET/POST /api/tickets/:ref/approvals` (chain; `{ decision: 'approve' | 'reject', comment }`), `GET /api/catalog-items[?all=true]`, `POST/PATCH /api/catalog-items/:id`. Catalog changes and decisions are audited.
- Migration `0001_approval_chains` adds `catalog_item_approvers` and `approvals.step`, and replaces the single `catalog_items.approver_id`.

## SLA timers, pause and escalation (ITSM-10)

Every ticket gets two clocks when it's ready to be worked: **first response** and **resolution**. A request waiting for approval gets them when it's approved.

These are the seeded **SLA definitions**; admins change them, or add ones for incidents or requests only, under *SLA definitions* (see below).

| Priority | First response | Resolution | Counted |
|---|---|---|---|
| P1 | 15 minutes | 4 hours | 24x7 |
| P2 | 30 minutes | 8 hours | 24x7 |
| P3 | 4 working hours | 3 working days | Mon–Fri 9:00–18:00 IST |
| P4 | 1 working day | 5 working days | Mon–Fri 9:00–18:00 IST |

A working day is 9 hours. Holidays in the `holidays` table don't count; none are seeded yet.

- **Response** stops when work starts, at the desk's first public reply, or at resolution, whichever is first.
- **Resolution pauses** while a ticket is *On hold*, and while it's *Resolved* and waiting for the requester. If they reopen it, the clock resumes with the time that was left. It stops when the ticket closes.
- **A priority change** moves both clocks to the new target. Time already used still counts.
- **Escalation:** a BullMQ job runs every minute. At 80% of a target it records *at risk*, and at the target a *breach*. Each event goes in the ticket's history, and the group's manager is emailed.
- **Auto-close:** a ticket left *Resolved* for 3 days with no reply from the requester closes itself. The history records the system as the actor.
- **Where it shows:** the ticket page lists its clocks under *SLAs*. Staff see a *Resolve by* column in the ticket list, and every clock under *Ticket SLAs*.
- The job needs Redis (`REDIS_URL`), and CI now starts it too. `SLA_SWEEP=off` stops the schedule (the e2e tests run sweeps themselves). `QUEUE_PREFIX` keeps environments that share a Redis apart.
- Migration `0002_sla_warn_at` adds `ticket_slas.warn_at`. Tickets raised before this change have no clocks.

## Email notifications (ITSM-11)

FlowDesk emails people about the tickets they're part of:

| Event | Who gets it |
|---|---|
| Ticket raised | The requester (a confirmation) |
| Routed or moved to a group, nobody assigned | Everyone in that group |
| Assigned to a person | That person |
| Approval needed | The approver whose turn it is, one step at a time |
| Public reply | The requester, or the assignee when the requester replies (and on a reopen) |
| Approved, resolved, closed (also auto-closed), rejected | The requester |
| SLA at risk (80%) or breached | The assignment group's manager |

Nobody is emailed about their own change, inactive users get nothing, and work notes are never emailed. Each email says what happened in a line or two and links to the ticket (`APP_URL`, default `WEB_ORIGIN`).

How it's sent:
- **Outbox:** each change records its notifications through `@nestjs/outbox`, in the same transaction. A change that rolls back emails nobody, and a crash or Redis outage only delays the email.
- **Queue:** the outbox relay turns each notification into one BullMQ job per recipient on the `emails` queue. A worker (`@nestjs/mail`) sends each one, and retries for about 17 minutes. Refused addresses fail at once.
- **No duplicates:** the `sent_emails` table records each email by its key. A job that runs twice doesn't send twice, and a resend keeps the same `Message-ID`.
- **Development:** emails go to Mailpit through `SMTP_URL`; read them at http://localhost:8025. Use `MAIL_TRANSPORT=log` to log them instead. Tests use an in-memory mailbox.
- **Production:** set `SMTP_URL` (STARTTLS on 587), `MAIL_FROM` and `APP_URL`. Apply the outbox's schema on deploy with `npx @nestjs/outbox migrate`, next to the Drizzle migrations. `OUTBOX_RELAY=off` and `MAIL_WORKER=off` turn off handing on and sending in a process that shouldn't do them.
- Migration `0003_sent_emails` adds `sent_emails`. The outbox keeps its own tables in the `nest_outbox` schema.

## Requester portal and knowledge base (ITSM-12)

**Portal.** Requesters land on a self-service home at `/` instead of the dashboard, which stays for the desk. It has:
- a "How can we help?" search over the knowledge base, with answers shown as they type
- *Report a problem*, and *Request something* with each catalog item one click away
- their open tickets, with a nudge when a resolved ticket waits for them to close or reopen
- the latest help articles

The new ticket form takes `?item=`, `?type=request`, `?category=` and `?title=`, so the portal and articles open it ready to fill in. While a requester describes a problem, it suggests up to three articles that might already answer it.

**Knowledge base** (`/kb`).
- Anyone can search and read published articles. Agents, managers and admins also write, edit, publish and archive them, and see drafts.
- Search is PostgreSQL full text (English), over the title and body, with title words weighted higher. It matches word prefixes and any of the words typed, ranking articles that match more of them first.
- Articles are written in a small Markdown subset: headings, lists, quotes, **bold**, `code` and links. It's rendered without HTML, so an article can't inject markup. The editor has a preview.
- A slug is made from the title when an article is created and doesn't change, so links keep working. Article changes are audited (`kb_article`).
- The seed adds four starter articles: raising a good ticket, Wi-Fi/VPN, printers, and email sync. Edit or archive them freely.
- API: `GET /api/kb/articles?q=&categoryId=&status=&limit=`, `GET/PATCH /api/kb/articles/:slug`, `POST /api/kb/articles`.
- Migration `0004_kb_search` adds the search index.

## Dashboard (ITSM-13)

The desk's home at `/` shows the work as it stands and how the desk is doing. Every figure links to the tickets behind it. Widgets can be moved and resized, and the layout is kept per user. The date range counts tickets *opened* in it.

**Workload:**
- tickets assigned to you, unassigned in your groups, and P1/P2
- open tickets at each stage of the flow, by priority and by group
- the latest tickets
- approvals waiting, for approvers

**Performance** (agents, managers and admins only):
- **Opened and resolved:** per day, per week past two months, or per month past a year. Days start at midnight in `REPORT_TIME_ZONE` (default `Asia/Kolkata`). Below it: how long resolution took, counting all hours.
- **SLA performance:** for first response and for resolution, how many clocks were met, breached or are still running, and the share met.
- **Needs attention now:** open tickets whose clock is still running and has passed its warning (at risk) or its target (breached). Two links open them in the ticket list.

API:
- `GET /api/reports/summary?from=&to=`, for staff
- the ticket list takes `sla=at_risk` or `sla=breached`

## Testing and the pilot (ITSM-14)

**Tests.** `pnpm --filter api test` runs the unit tests and `pnpm --filter api test:e2e` the end-to-end suite (needs `pnpm infra:up`). Besides each feature's own tests:
- `permissions.e2e-spec.ts` calls every endpoint as each role (anonymous, requester, approver, agent, manager, admin) and checks who gets in. It also checks who sees whose ticket.
- `plan.e2e-spec.ts` checks the running SLA targets against the plan's P1 to P4 table.
- `account.e2e-spec.ts` covers changing your own password, admin resets, the sign-in limit and CSV import.

**Accounts.**
- **Own password:** everyone can change it (key icon, or the account menu), which signs out their other devices.
- **Temporary passwords:** a password an admin chooses is temporary: a new account, a reset (*Reset password* on the Users page), an import, or the seeded admin. The person picks their own at next sign-in.
- **Sign-in limit:** `SIGNIN_LIMIT` attempts a minute per person and address (10 by default), and `SIGNIN_IP_LIMIT` a minute per address across all accounts (60 by default). See *Plans and rate limits*.
- **Import:** *Users, Import people from a file* takes a CSV (`name,email,roles,group`). It checks the file first and creates everyone or no one, with each temporary password shown once.

**Pilot.** [docs/pilot.md](pilot.md) is the runbook. `compose.pilot.yml` runs the whole app on this PC for the office network: nginx serving the web app on port 80, the API, PostgreSQL, Redis, and Mailpit on `localhost:8026`. It reads `.env.pilot` (copy `.env.pilot.example`; never committed). The API migrates and seeds its database when it starts. New settings:
- `COOKIE_SECURE`, false only for plain HTTP
- `SMTP_STARTTLS`
- `TRUST_PROXY`
- `SIGNIN_LIMIT`

Migration `0005_password_change_required`.

## Access by role, portal and records

**Access by role** became **access control rules** in the next change; see below.

**Availability.** The account menu (top right: name, status, theme, password, sign out) sets your status: available, busy, away or offline (`PATCH /api/me`). It shows next to people on the users and group pages.

**Separate lists and forms.** Users, groups, categories and catalog items each have a list (`/users`) and a record page (`/users/:id`, `/users/new`), linked both ways with *Related* links. A group's page adds and removes members. `/incidents` and `/requests` are separate lists with separate forms (`/incidents/new`, `/requests/new`); old `/tickets/new` links redirect.

**Portal.** People without a staff role always see the self-service portal: report an incident, request a catalog item, follow their tickets, read help articles. Staff can open it at `/portal`.

**Dashboard.** In edit mode every widget has an edit button: rename a built-in widget, or turn it into your own widget with a different filter, in the same place.

Migration `0007_availability_and_access`.

## Access control, SLA definitions and list columns

**Access control.** *Administration, Access control* (`/acl`, admins only) lists rules. A rule names a table, an operation (read, create or write), optionally one field, the roles it's for (none ticked means everyone), and for incidents and requests which records: every record, raised by or for them, in their groups, assigned to them, or in their approval chain.
- Someone may do something when any active rule for that table and operation names one of their roles and its condition holds for the record. With no rule, nobody can.
- **Field rules** narrow one field. Once a field has a rule, only the people its rules let in may use it, and they still need the record rule. Ticket fields: priority, category, assignment group and assignee (write), work notes (read and write), and raising a ticket for someone else (create). Users: roles (write).
- Incidents and service requests have their own rules, so each type of ticket can be opened up or closed down on its own.
- The defaults reproduce the earlier behaviour. A few built-in rules can't be changed or deleted: admins manage users and their roles, so nobody is locked out, and everyone reads categories and the catalog, which the ticket forms need. *Reset to defaults* puts the starting rules back.
- The API checks the rules in every policy and in the ticket list's query (`AccessService`). `/api/me` carries a per-table summary that the web app uses to show only what someone can open; the ticket page gets which fields they may change. `GET`/`POST /api/acl-rules`, `PATCH`/`DELETE /api/acl-rules/:id`, `POST /api/acl-rules/reset`; each change is in the audit trail.

**SLA definitions.** *SLA definitions* (`/slas`) lists the targets per priority and ticket type, with how many clocks are running on each; a definition's page has its settings and its ticket clocks as a related list. A definition for incidents or requests only wins over one for both. One active definition per priority and type. Changes apply to new tickets; open tickets keep their targets. Admins create and change them; staff read them (the `slas` table in access control).

**Ticket SLAs.** *Ticket SLAs* (`/ticket-slas`) lists every clock, filtered by stage, clock and ticket type, and only for tickets the person can read. `GET /api/sla-definitions`, `GET /api/ticket-slas`.

**List columns.** Every list has a *Columns* button for people with the **List editor** role: tick and order the columns, then *Save for everyone*, or go back to the defaults. Each list keeps its own layout (incidents, requests, users and so on). Nobody has the role at first: an admin adds it on the user's page. Being an admin isn't enough. `GET /api/list-layouts`, `PUT`/`DELETE /api/list-layouts/:list`.

Migrations `0008_acl_rules_sla_definitions_list_layouts` (new tables; the SLA policies get names) and `0009_drop_table_access` (removes the old role × table grid). Back up before applying them to the pilot.

## Subtasks, and tables and fields

**Subtasks.** An incident or request being worked can be split into subtasks (*New subtask* on the ticket), each handed to any assignment group and, optionally, one of its members. They're numbered `TASK0001001` and onwards, listed under the ticket and in *Service desk, Subtasks* (`/subtasks`: open, closed or all, by queue). A subtask goes Open, In progress, On hold, then Complete (with a note) or Cancelled (with a reason). The parent can't be resolved while any subtask is open: its Resolve button says which ones are left, and the API refuses with 409. Subtask changes are on the subtask's history, and adding, closing or reopening one is on the parent's. Access rules cover the `subtasks` table like the others: staff can read, add and change them by default. `POST /api/tickets/:ref/subtasks`, `GET /api/subtasks`, `GET`/`PATCH /api/subtasks/:ref`, `POST /api/subtasks/:ref/transitions`, `GET /api/subtasks/:ref/activity`.

**Tables and fields.** *Administration, Tables and fields* (`/tables`, admins only) shapes every table: incidents, requests, subtasks, users, groups, categories, catalog items, knowledge articles and SLA definitions.
- **Add a column**: text, long text, number, date, yes or no, or a choice from a list, with optional help text. It shows on the table's forms, and as a column a list editor can add to its list. Added columns are stored in each record's `custom` values under `u_<name>`.
- **Available, mandatory, hidden.** Any field that isn't the record's title-like core (title, priority, name and so on) can be switched off, made mandatory or hidden. Off removes it from forms and lists and never asks for it, keeping values already saved. Mandatory beats hidden.
- **By state.** For tables with states (tickets, subtasks, articles) each state can say otherwise, for example *Asset tag mandatory when resolved*. A state's rule applies when a record moves into it and while it stays there; the API checks it, so it holds outside the forms too.
- Hidden is about tidy forms, not security: to keep a field from someone, use an access control rule. Columns can't be deleted, only switched off, so their values stay in the audit trail. `GET /api/tables`, `POST /api/tables/:table/fields`, `PATCH /api/tables/:table/fields/:key`.

Migration `0010_subtasks_and_table_fields` adds both, the subtask access rules and an empty `custom` value on every table. Back up before applying it to the pilot.

## Exporting data

Every list has **Export** (CSV, XML or JSON): incidents, requests, subtasks, users, groups, categories, the catalog, knowledge and SLA definitions. The API is `GET /api/export/<table>?format=csv|xml|json`, with the list's own filters for tickets and subtasks (`status`, `priority`, `q`, `group`, `assignee`, `from`, `to`…).

- **What's in it:** what the person may see, nothing more. Tickets and subtasks use their list's filters and the access rules' read conditions (`listWhere` in each service). Requesters export only their own tickets. Only admins export people, and passwords or sign-in details never leave. Group members are left out for anyone who can't read users. Knowledge readers get published articles only.
- **Columns:** the built-in fields, then every active added field. References are readable: people by email, groups and categories by name, a subtask's parent by number. `sys_id` holds the row's id, so a file can come back in as updates once import exists.
- **Formats** (`src/data-transfer/formats.ts`):
  - CSV is UTF-8 with a byte-order mark (so Excel reads it correctly), with labels as headers. A cell starting with `=`, `+`, `-`, `@` or tab gets a leading `'`, so spreadsheets don't run it as a formula.
  - XML has one `<row>` per record and one element per column key; lists are `<item>`s.
  - JSON carries `columns` and `rows`.
- **Size:** up to 10,000 rows per export. A bigger view is refused with a request to narrow the filter. Cloning (planned, see [design/instance-transfer.md](design/instance-transfer.md)) is for whole workspaces.

## Importing data

**Administration → Import data** (`/import`) brings a CSV or XML file into incidents, service requests, groups, categories or knowledge articles. People have their own import (`/users/import`), which hands out temporary passwords.

1. **Choose the table and the file** (up to 2,000 rows, 5 MB). FlowDesk suggests a field for each column by its name or label. It also knows some other tools' names: `short_description` and `caller_id` for title and requester, for example.
2. **Check the columns.** Any column can be set to another field or to Ignore.
3. **Choose how rows find existing records:**
   - by number, name or slug;
   - by Sys ID (files exported from FlowDesk);
   - or not at all, so every row is new.
4. **See what each row would do:** create, update, no change or error, with the reason. Nothing is written yet.
5. **Import.** If any row has an error, the import is refused unless you choose to skip those rows. Each import is listed under *Recent imports*, with its counts and its errors.

**How rows are written.** Every row goes through the same service as the screens (`TicketsService`, `RoutingService`, `KbService`), so access rules, required fields, routing and SLAs apply as usual.
- References are looked up readably: people by email, assignees must be staff, groups, categories and catalog items by name.
- Priorities may be `P2`, `2` or `2 - High`.
- Imported tickets send no emails unless *Email people* is ticked. They're written with `quiet: true`, which skips the outbox.
- Each row is its own write, so a row that fails while importing doesn't undo the rows before it. The preview catches nearly every failure first.
- A file that names the same record twice is an error on the second row.

**What isn't imported yet:**
- ticket status and dates (imported tickets start as new tickets do);
- the title and description of existing tickets (FlowDesk never edits them);
- group members;
- subtasks, comments and attachments.

**XML.** `src/data-transfer/parse.ts` reads files shaped as rows: a root element, one element per row, one element per field, and `<item>`s for lists. It's a small strict reader with no dependencies. DOCTYPE and entity declarations are refused, so XML entity attacks (XXE, entity bombs) can't happen, and nesting is capped. FlowDesk's own XML exports import back unchanged, so exporting, editing and importing again is a round trip.

The API is `POST /api/import/<table>` with `{ format, content, filename?, mapping?, match: 'key' | 'sys_id' | 'none', dryRun = true, skipErrors, notify }`, and `GET /api/imports` for the history (staff only). Migration `0017_data_imports` adds the history table.

## Config sets

**Administration → Config sets** (`/config-sets`, admins only) moves setup from one FlowDesk to another: build a catalog item on test, then move exactly that change to production. FlowDesk's take on update sets.

**Recording.** Setup changes are recorded as you make them:
- what's recorded: groups, categories, catalog items and their approvers, SLA definitions, fields and field rules, access rules, list layouts and topics;
- where it goes: your *current* set, shown in the top bar as "Config set: …". With none chosen, changes go to the workspace's **Default** set, so nothing is lost;
- one entry per record: editing a record again replaces its entry with the latest state.

Entries are portable snapshots: references are written by name or email, never by id. A topic's "create request" block names its catalog item.

Every service that writes these tables calls `ConfigRecorder` in the same transaction as its write. `src/config-sets/recording.spec.ts` fails if a file writes a setup table without calling it.

**Moving a set:**
1. **Mark it complete.** A complete set is frozen; *Reopen as a copy* starts a new one from it. A set marked *Ignore* is kept but never exported. Entries can be moved to another set, or removed from one.
2. **Export** it as a `.configset.json` file. Records the set points at but doesn't carry come along as they are now, "included because" the record that needs them (a group a category routes to, for example).
3. **Retrieve** the file on the other instance. Nothing changes yet.
4. **Preview.** Each entry shows create, update, delete, no change, **conflict** (changed on both sides, or here already with different settings), **missing reference** (points at someone or something that isn't here) or **can't be applied**. A conflict needs a choice: take the set's version, or skip it. A missing or failing row must be skipped.
5. **Commit.** The changes are applied in one transaction, in dependency order (groups, categories, catalog, SLAs, fields, access rules, layouts, topics), through each screen's own validation. The commit is recorded in the committer's current set, so a set can move test → staging → production.
6. **Back out.** Each record is put back as it was before the commit. This is refused if any of them changed since.

**Matching.** FlowDesk remembers which record here each record from another instance became (`transfer_links`), so later sets update the same record even after a rename. The first time, records are matched by name (an SLA by priority, type and name; a field by table and key; an access rule by what it covers).

**Safety:**
- Built-in access rules are never changed by a set.
- A field can't change type.
- **Signing.** Files are signed with `TRANSFER_KEY` (HMAC-SHA256) when it's set: the same value, at least 32 characters, on each instance. An edited file is refused. An unsigned file needs *I trust where this file came from*.
- A set from a newer FlowDesk (more migrations) is refused, and so is a set made on the same instance.

**Not built yet:**
- AI agents, business calendars and holidays, workspace settings and knowledge articles aren't recorded.
- Merging sets isn't built.
- Missing references can't be mapped to another record: bring the record in a set first, or skip the row.
- Values for added fields are copied as they are, even if the field doesn't exist on the target.
- Files are JSON only (no XML), up to 5,000 entries.
- Config sets are for admins: there's no separate `instance_admin` permission yet.

The API is under `/api/config-sets`: list and create; `current`; `retrieve`; and per set `export`, `preview`, `entries/:id/choice`, `commit`, `back-out`, `move`. Migration `0018_config_sets` adds `instance`, `config_sets`, `config_set_entries`, `config_current` and `transfer_links`.

## Cloning

**Administration → Cloning** (`/cloning`, admins only) copies a whole workspace into a new workspace, here or on another FlowDesk. That covers setup, people, tickets, subtasks, comments, attached files, approvals, SLA timers, knowledge articles, list layouts, topics, AI agents and history. It works in two steps: download a `.flowdesk-clone` file from the source, then make a new workspace from it on the target. The workspace you're in is never changed.

**Two kinds of clone:**

| | A copy to test with | Moving to another server |
|---|---|---|
| People | Become *Person 1*, *Person 2*… with `example.invalid` emails, everywhere their names and emails appear (ticket text and history included); switched off, no passwords | As they are, passwords, MFA and single sign-on links included |
| Who signs in | An admin you name when restoring (an email with no account on that server yet) | Everyone, with their own password |
| AI agent keys | Left out; agents arrive switched off | Carried, then encrypted with the target's `SECRETS_KEY` |
| Ticket text | Kept, unless *also blank ticket text* is ticked (then attachments are left out too) | Kept |
| File | Encrypted when `TRANSFER_KEY` is set, otherwise restored only with *I trust where this file came from* | Always encrypted: needs the same `TRANSFER_KEY` on both servers |

People's emails are unique per server, so a move can only land on a server its people aren't on yet; the restore lists who's already there. A test copy can be made on the same server.

**How it works** (`src/cloning/`):
- **The file.** It holds gzipped JSON. When `TRANSFER_KEY` is set it's encrypted with AES-256-GCM, which also refuses an edited file.
- **New ids.** Every row gets a new id. Every id anywhere in the data (columns, JSON such as topic flows and the virtual agent setting, and text such as sent-email keys) is rewritten through one old→new map. A reference to something outside the workspace is cleared, or its row left out.
- **What's kept.** Ticket and subtask numbers and their counters stay the same. SLA timers come across as they are, and so does the record of reminders already sent, so nothing is sent twice.
- **No emails.** Rows are written straight to the database in one transaction, so nobody is emailed.
- **Config sets.** Records from the source are linked (`transfer_links`), so config sets moved from it later update the same records.
- **Coverage.** `clone-tables.spec.ts` fails if a table is neither cloned nor deliberately left out. Never cloned: sign-in sessions and tokens, API tokens, config sets, import history.

**Refreshing an existing workspace.** *Refresh this workspace from a clone* on the same page replaces everything in the workspace you're in with a clone file. Use it to bring a test workspace up to date with production.
- **Confirm.** You type the workspace's name to confirm.
- **Backup first.** In the same transaction, FlowDesk saves the workspace as it is to an encrypted clone file on the server, so it needs `SECRETS_KEY` set. The backup is kept for 7 days.
- **What's kept** (all ticked by default):
  - its admins, with their passwords, MFA and sign-ins (whoever refreshes is always kept, and stays signed in);
  - its AI agents' keys, for agents of the same name and provider in the clone;
  - its logo, brand name, plan and rate limits.
- **What's always the same:** the workspace's name and id. In a moved clone, someone with the same email as a kept admin is that admin.
- **What changes for the people kept:** they're in no group afterwards.
- **What the clone doesn't carry:**
  - The other people's sessions end.
  - Config sets stay, unowned where their maker left.
  - Import history goes.
- **Undo.** *Backups from refreshes* lists the backups. **Undo refresh** puts back the latest one with the same ids, records, people, files and config set links. Only someone who was in the workspace before the refresh can undo it.
- **Storage.** Old files are removed from storage once the refresh commits.

**Not built yet:**
- the background job and the command-line clone for very large workspaces (files are capped at 200 MB and handled in memory);
- pulling directly from another server;
- an `instance_admin` permission of its own.

The API is `GET /api/clones/export?mode=test|move&maskText=true|false`, `POST /api/clones/restore` (multipart: `file`, `name`, `trust`, and `adminName`, `adminEmail`, `adminPassword` for a test copy), `GET /api/clones/status`, `POST /api/clones/refresh` (multipart: `file`, `confirm`, `trust`, `keepAdmins`, `keepAgentKeys`, `keepBranding`), `GET /api/clones/backups` and `POST /api/clones/backups/:id/undo` (`{ confirm }`).

## System logs

The server keeps what it logs in the `system_logs` table, as well as printing it.
- **What's kept.** Warnings and errors from every part of the app: failed requests (with their stack), jobs, mail, AI agents, Redis and the rest. Set `SYSTEM_LOG_LEVEL` to `log` or `debug` to keep more. Nest's start-up lines (modules loaded, routes mapped) are never kept.
- **How it's written.** `SystemLogger` (`src/system-logs/`) replaces Nest's console logger in `main.ts`. Entries queue in memory and are written in batches every 2 seconds. If the database can't take them, they're dropped with a line on the console, and a later entry says how many were lost, so logging never breaks a request.
- **Which workspace.** Each entry names the workspace it happened in when the server knows it (a signed-in request, or a job for one workspace).
- **How long.** Entries are deleted after `SYSTEM_LOG_DAYS` (30) days, checked hourly.
- **Who sees them.** **Administration → System logs** (`/system-logs`) lists them newest first, filtered by level and by text in the message or source, with a stack under each error.
  - Admins see their own workspace's entries.
  - Admins whose emails are in `SYSTEM_LOG_ADMINS` see everything, server-wide entries included, with a Workspace column.
- **API.** `GET /api/system-logs?level=warn&q=smtp&before=<id>&limit=100`, newest first. `next` is the `before` for the next page.
- **Not in clones.** Clones never carry them: the logs belong to the server.

## Plans and rate limits

Every workspace has a usage **plan** (`organisations.plan`: free, standard, business or enterprise; migration `0016_plans` puts existing workspaces on standard) and optional **overrides** for a custom deal (`organisations.rate_limits`, such as `{"aiMessagesPerDay": 5000}`). The limits for each plan are in `src/rate-limits/plans.ts`, the only place that knows plans. A subscription only has to set those two columns, then call `PlanLimitsService.forget(orgId)` (or wait up to a minute for the cache).

| Limit | Counted per | Free | Standard | Business | Enterprise |
|---|---|---|---|---|---|
| Requests, per minute | person | 120 | 300 | 600 | 1,200 |
| AI messages, per hour | person | 20 | 60 | 200 | 500 |
| AI messages, per day | workspace | 100 | 1,000 | 5,000 | 20,000 |
| Topic steps, per minute | person | 20 | 60 | 120 | 300 |
| New tickets, comments, subtasks and articles, per hour | person | 60 | 300 | 1,000 | 3,000 |

Sign-in, sign-up and password changes are limited apart from plans: `SIGNIN_LIMIT` a minute per person and address, and `SIGNIN_IP_LIMIT` a minute per address.

**How it works.** `RateLimitsModule` sets up `@nestjs/throttler` as a global guard, right after authentication so it knows who is calling. Every signed-in request counts against the per-person limit; routes marked `@RateLimit('ai' | 'topics' | 'records' | 'signin')` also count against that group. Counts live in Redis (`<QUEUE_PREFIX>:rl:*`), shared by every API process and kept across restarts; if Redis is unreachable they fall back to the process's memory. Over a limit the API answers 429 *Too many requests* with a `Retry-After-<limit>` header, and the person stays blocked for the rest of that window. `RATE_LIMITS=off` turns the plan limits off (the e2e tests do); the sign-in limits always apply.

**Who sees and changes them.** Admins see the plan and the limits in force under *Workspace* (`GET /api/organisation/limits`). Nobody can change a plan through the API: whoever runs FlowDesk sets it, for now in SQL:

```sql
update organisations set plan = 'business', rate_limits = '{"aiMessagesPerDay": 8000}' where name = 'Acme';
```

## Backlog status

- [x] ITSM-1 Requirements draft (POA defaults, awaiting stakeholder sign-off)
- [x] ITSM-2 Data model (`apps/api/src/database/schema.ts`) and seed
- [x] ITSM-3 Repository, database, CI (deployment target still to be chosen)
- [x] ITSM-4 Sign-in and role-based access
- [x] ITSM-5 Create, list and view tickets (API + web)
- [x] ITSM-6 Status changes and audit trail
- [x] ITSM-7 Assignment groups and auto-routing
- [x] ITSM-8 Comments, work notes and attachments
- [x] ITSM-9 Service catalog and approvals
- [x] ITSM-10 SLA timers, pause and escalation
- [x] ITSM-11 Email notifications
- [x] ITSM-12 Requester portal and knowledge base
- [x] ITSM-13 Dashboard
- [x] ITSM-14 Test permissions, workflows and SLAs; pilot ready to run (docs/pilot.md)

## Branding, the portal, and AI

**Branding.** *Administration, Branding* (`/branding`, admins only) sets the header: a logo (PNG, JPEG or WebP up to 512 KB, checked from its bytes and kept on the attachments disk), the name beside it (the workspace name by default), and whether FlowDesk shows next to it ("FlowDesk × Acme") or not. `GET /api/organisation` returns `brandName`, `showFlowdesk` and `logoUrl`; `PUT`/`DELETE /api/organisation/logo`, `GET /api/organisation/logo`.

**The portal.** Everything a requester does lives under `/portal`: home, `/portal/report`, `/portal/request`, `/portal/tickets` (open, waiting for you, closed), `/portal/tickets/:ref`, `/portal/kb`, `/portal/kb/:slug` and `/portal/approvals`. People without desk access (no agent, manager or admin role) get only these and their account pages; old desk links, including those in emails, redirect to the same page in the portal. Staff can open the portal too.

**Access tokens and the MCP server.** Anyone can connect an AI assistant (*account menu, Connect an AI assistant*, `/account/tokens`). A token is `fd_…`, shown once, stored as a hash, read-only or read-write, and expires after 7, 30, 90 or 365 days or never. It opens `POST /api/mcp` (Streamable HTTP) and nothing else; the session cookie doesn't open the MCP server. Its tools, all run as the token's person through the same services and access rules: `search_articles`, `read_article`, `list_tickets`, `get_ticket`, `create_ticket`, `add_comment`, `change_status`. A read-only token is refused the last three. `GET`/`POST /api/tokens`, `DELETE /api/tokens/:id`.

**AI agents.** *Administration, AI agents* (`/agents`, admins only) adds Claude, ChatGPT or Gemini with the workspace's own API key, encrypted with `SECRETS_KEY` (AES-256-GCM) and never sent back. Each agent gets the same tools as above, chosen one by one, extra instructions, and who may chat with it: everyone, staff only, or nobody. The chat button sits at the bottom right of the portal and the desk; the agent acts as the person chatting and is told to ask before changing anything. *Check connection* makes one small call to test the key. `GET /api/agents/available`, `POST /api/agents/:id/chat`, `GET`/`POST /api/agents`, `GET`/`PATCH`/`DELETE /api/agents/:id`, `POST /api/agents/:id/check`.

Migration `0012_branding_tokens_agents` adds the logo and brand columns and the `api_tokens` and `ai_agents` tables. Back up before applying it to the pilot, and set `SECRETS_KEY` in `.env.pilot` before adding agents.

**AgentDesk (portal).** *Administration, AgentDesk* (`/agentdesk`, admins only) sets up the helper at the bottom right of the portal: on or off, its name (AgentDesk unless you change it), its greeting, and the AI behind it. With no AI it is guided: report a problem, request something, check your open tickets, and help-article search on whatever is typed, with "Still stuck? Report it" carrying the text into the incident form. Pick an AI agent and free text goes to that agent instead, which answers everyone in the portal under AgentDesk's name whatever its own chat setting, acting as the person chatting. Removing that agent returns it to guided. Stored in `organisations.virtual_agent` (migrations `0013_virtual_agent` and `0014_agentdesk`, which renames workspaces still on the old default name). `GET`/`PATCH /api/virtual-agent`; chat goes through `POST /api/agents/:id/chat` with `via: 'virtual-agent'`.

**Agent Panel (desk).** The AgentDesk button left of your name in the top bar opens the Agent Panel: chat with the AI agents set to chat with staff or everyone, beside whatever page you're on. Unpinned it is a dropdown under the button that closes on a click outside or Escape; pinned it docks on the right while the page makes room. Open and pinned are remembered per browser, and each agent keeps its conversation until you start a new one.

**Topics.** *Administration, Topics* (`/topics`, admins only) designs guided conversations on a flow canvas (React Flow): drag blocks from the palette, or click one to drop it in the middle, and join a block's ways out to the next block. Blocks: Message, Ask a question (typed, or buttons with one way out each), If (equals, contains, empty, not empty; Yes and No), End, Search articles, Create incident, Create request (a catalog item), Update ticket (reply, move to a status with its note, or change priority) and Create article (a draft; only people who may write articles). Answers are saved under a name and used as `{name}` in later text, beside `{user_name}`, `{user_first_name}` and `{user_email}`; creates save the new number or address the same way, so a later block can update `{ticket}`. Each topic runs in the portal (AgentDesk), the desk (Agent Panel) or both, starts from its button, when typed text contains one of its keywords, or when an AI agent there offers it (agents see the topics' names and descriptions and mark one with `[[topic:<id>]]`, shown as a button). New topics start off; admins can still run them with *Try it*. Everything a topic does runs as the person chatting, through the same checks as the forms, and is audited.

The flow is stored as JSON in `topics.flow` (migration `0015_topics`) and checked on save: one Start, arrows only to blocks that exist, each way out used once, valid data for each block. Runs keep no server state: `POST /api/topics/:id/run` with `{ where }` starts one, and with `{ where, state, answer }` answers the question it stopped at. `GET /api/topics/available?where=portal|desk` lists what someone may start; `GET`/`POST /api/topics` and `GET`/`PATCH`/`DELETE /api/topics/:id` manage them.

## Sorting, Sys IDs, linked tickets, search and agent sessions

**Sorting lists.** Click a column's name to sort by it: once for ascending, again for descending, with an arrow beside the name showing which way. Ticket lists (incidents, requests, all tickets) and the subtasks list are paged, so the server sorts them across every page: the order is in the address (`?sort=priority&dir=desc`) and goes to `GET /api/tickets` and `GET /api/subtasks` as `sort` and `dir` (any built-in column key, or an added column's `u_` key; an unknown key keeps newest first). Every other list sorts the rows on screen, dates by time, numbers as numbers and empty values last.

**Sys IDs.** Every record has a Sys ID: its `id`, a uuid that never changes. Every list has a *Sys ID* column, hidden by default: a list editor can show it with *Columns*. Paste a Sys ID into a list's search box (tickets, subtasks, users, groups) or the global search and press Enter to open its record, if you're allowed to. `GET /api/search/sys-id/:id` returns the record's table, title and page, or 404 when it doesn't exist or isn't yours to see. It knows tickets, subtasks, articles, users, groups, categories, catalog items, SLA definitions and ticket SLAs, and for admins access rules, AI agents, topics, fields, config sets and agent sessions.

**Row menu.** Right-click a row in any list for *Copy Sys ID*, and *Copy number* where the record has one (tickets, subtasks). Shift and right-click gives the browser's own menu.

**Group by.** Right-click a column's name and choose *Group by <column>* to gather rows that show the same value under one heading, with a count; click a heading to fold its rows away. Rows with no value come last, under *(empty)*. Ticket and subtask lists group the page that is loaded, so sort by the same column first to keep each group together. Grouping is your own choice for that list, kept in this browser; *Remove grouping*, in the same menu or above the list, turns it off.

**Parent and child tickets.** A ticket can have one parent and any number of children. Each ticket's page has a *Parent and child tickets* section listing the other side of each link; staff who can change either ticket while it's being worked can *Set parent*, *Add child* or *Remove* a link. A ticket can't be its own ancestor. A parent can't be resolved while one of its children is still open (not resolved, closed or rejected), as with subtasks: its Resolve button says which, and the API refuses with 409. Links show only the tickets you may read, and each change is on both tickets' history. `PUT`/`DELETE /api/tickets/:ref/parent`, `POST /api/tickets/:ref/children`, `DELETE /api/tickets/:ref/children/:child`; the ticket's `parent`, `children`, `openChildren` and `canLink`. Stored in `ticket_links` (one row per child), which clones carry.

**Global search.** The search box in the desk's top bar, left of the Agent Panel button, finds tickets, subtasks, help articles and people by number, Sys ID, title or name. Results drop down grouped by type, a few each, and only ever include what you could find in that list yourself. *Ctrl+K* (⌘K on a Mac) jumps to it; arrow keys pick a result; Enter opens the full results page (`/search?q=`), or the record itself when you typed a number or Sys ID. `GET /api/search?q=&limit=` returns `exact` (the record a number or Sys ID names) and `groups`.

**Agent sessions.** Every conversation with an AI agent is recorded, from the Agent Panel and from AgentDesk alike: who, which agent, where (the panel or AgentDesk, and the page it was opened on), when it started and ended, every message, each tool the agent called (with what it was given and whether it was refused) and the tickets it raised. *Administration, AI, Agent sessions* (`/agent-sessions`, admins only) lists them; open one for its transcript. A session ends when the person starts a new conversation or leaves the page, or after an hour without a message. Sessions are deleted automatically 90 days after they started (an hourly job on the `agent-sessions` queue). Clones don't carry them. `GET /api/agent-sessions`, `GET /api/agent-sessions/:id`, `POST /api/agent-sessions/:id/end` (your own); chat sends `sessionId` and `page` and gets `sessionId` back.

Migration `0020_ticket_links_agent_sessions` adds the `ticket_links` and `agent_sessions` tables. Back up before applying it to the pilot.

## Condition filters and the task board

**Condition filters.** Every list has a *Filter* button beside *Columns*. It opens a row of three boxes, as in ServiceNow: a field, what to compare (*is*, *is not*, *contains*, *starts with*, *is one of*, *is empty*, *is more than*, *on*, *before*, *after*, *in the last N days* and the rest, depending on the field) and a value. *Add condition* adds another row, joined to the one before by *and* or *or*; an *or* binds to the condition just before it, so *Priority is P1 or Priority is P2 and Status is New* reads as (P1 or P2) and New. *Run filter* applies it. The filter then shows above the list as a breadcrumb: remove one part with its ×, click *Filtered* to change it, or *Clear filter*.

Ticket lists (incidents, requests, all tickets) and the subtasks list filter on the server, across every page, on their own fields (number, title, description, priority, status, category, requester, group, assignee, dates) and, on the incident, request and subtask lists, the columns admins added. The filter is in the address as an encoded query, ServiceNow's format (`?filter=priorityINP1,P2^status=new`), so a filtered list can be bookmarked or shared, and *Export* downloads exactly what it shows. `GET /api/tickets` and `GET /api/subtasks` take it as `filter` and refuse a field, operator or value they can't use with 400 saying which. Text compares without case; dates compare by the day they fall on in the workspace's time zone (`REPORT_TIME_ZONE`). Every other list filters the rows on screen by the text its columns show; that filter is your own and lasts while the browser tab is open.

**Task board.** *Service desk, Task board* (`/board`, staff) shows open work as cards in lanes. Choose incidents, service requests or subtasks; lanes by status or by priority; and whose work (your groups, yours, your groups' unassigned, or everything you can see), and narrow it with the same *Filter*. Each card shows its number, title, priority or status, who has it, and when it's due. Drag a card to another lane to change it: by status, only the lanes the ticket's own page would allow light up (*Start work*, *Put on hold*, *Resolve* and so on), and a move that needs a reason or a resolution note asks for it first. By priority, any open card moves between P1 and P4. A refused move puts the card back and says why. Each card's *Move to* menu does the same from the keyboard. The board loads the newest 100 cards of a view; filter to see the rest. Ticket and subtask list items now carry `moves`, the status changes you may make to each.
