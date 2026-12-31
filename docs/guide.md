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
- Roles: `requester`, `agent`, `approver`, `manager`, `admin`, `list_editor`, `sales`, `sales_manager`, and one for each part of the desk: `viewer`, `problem_manager`, `change_manager`, `asset_manager`, `knowledge_editor`, `desk_setup` and `people_admin` (see *Roles* under Access control). A user can have several. Two are not for admins to give: `customer`, which comes with portal access, and `hr`, given by HR. Every route is closed unless it declares a policy (`@Can(...)`) or is `@Public()`.
- Organisations sign up from the homepage (`POST /api/signup`): each gets its own workspace with the starter groups, SLAs, catalog and articles, and its first admin. The workspace is made once the link emailed to that address is opened (`POST /api/signup/confirm`), where its admin chooses a password, so sign-up needs outgoing email. The answer is the same for an address that has an account. `SIGNUP=closed` stops new workspaces, including ones made by restoring a clone. Inside a workspace, admins create users (`POST /api/users`).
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
| Any status before Resolved → Closed | The requester, with *Cancel ticket* | A reason, if they like |

- `POST /api/tickets/:ref/transitions` `{ to, note }`; the detail response lists `allowedTransitions` for the caller, and `canEdit`.
- `PATCH /api/tickets/:ref` (staff, open tickets only): `priority`, `categoryId`, `assignedGroupId`, `assigneeId`.
- `GET /api/tickets/:ref/activity`: every change, who made it, and the before and after values.
- Changes are conditional on the status that was checked, so two racing changes can't both apply.
- Pending approval → Assigned / Rejected arrives with approvals (ITSM-9).
- **Cancelling:** whoever raised a ticket, a customer included, can cancel it until it's resolved: `POST /api/tickets/:ref/cancel` `{ reason? }`, and `canCancel` in the detail response. It closes for good with "Cancelled by the requester" as its note, and with no resolved time, so it doesn't count as resolved. Its SLA clocks stop, its open subtasks are cancelled and approvals still waiting are skipped; child tickets carry on. Asking to move a ticket to Closed never cancels it, so chat topics can't do it by accident.

## Assignment groups and routing (ITSM-7)

Admins manage groups, their members and category routing under **Groups** (`/routing`).

- A new ticket goes to a group automatically: a request goes to its catalog item's group, and anything else goes to its category's default group. The ticket then starts as Assigned, and the activity log shows the move as a *System* action.
- Requests that need approval stay New until the approval step (ITSM-9). Tickets with no category, or a category with no group, stay New, and the group ticked *Sorts new tickets* (on its page under Groups; Service Desk to begin with) is emailed about them. With nobody in that group, managers and admins are. When an agent gives a New ticket a category, it is routed the same way.
- Only members of a ticket's group can be assigned to it. If the ticket moves to a group its current assignee isn't in, it is unassigned and goes back to that group's queue. Starting work only takes the ticket for the agent if they're in its group.
- Ticket list queues for staff: *My groups*, *My groups, unassigned* and *Assigned to me*. In the API these are `group=mine|<id>` and `assignee=me|none|<id>`. *My groups* are those someone is in and those they manage.
- API: `GET/POST /api/groups`, `PATCH /api/groups/:id`, `PUT/DELETE /api/groups/:id/members/:userId`, `GET /api/categories[?all=true]`, `POST/PATCH /api/categories/:id`. Every change is recorded in the audit log.

## Comments, work notes and attachments (ITSM-8)

The ticket page shows one conversation: replies, work notes and the ticket's history, oldest first.

- **Replies** are visible to everyone who can see the ticket. A requester can reply on their own tickets.
- **Work notes** are visible to agents, managers and admins only, and so are the files attached to them. To a requester, a work note's file doesn't exist (404).
- The desk's first public reply sets the ticket's **first response** time and stops its response SLA. Work notes don't count.
- Closed and rejected tickets take no new replies or notes.
- **Attachments:** up to 5 files of 10 MB each per reply or note. Allowed: images (PNG, JPEG, GIF, WebP), PDF, plain text and logs, CSV, and Word/Excel/PowerPoint (.docx, .xlsx, .pptx). The type is checked from the file's bytes, not its name, and anything else is refused with 415. A refused note leaves no file behind. A new ticket's form takes files too; they become its first reply.
- Files are stored with `@nestjs/storage` on a private disk in `apps/api/storage/` (`STORAGE_ROOT`, git-ignored). They're downloaded through the API, which checks access first, so there are no public links. For a deployment with several instances, switch the disk to S3 or R2 in `src/storage/storage.config.ts`.
- API: `GET/POST /api/tickets/:ref/comments` (JSON, or multipart with `body`, `internal` and `files`), and `GET /api/tickets/:ref/attachments/:id`.

## Service catalog and approvals (ITSM-9)

Admins manage the catalog under **Catalog** (`/catalog`): each item's description, category, fulfilment group, default priority, the questions on its request form, and its approval chain.

- **Approval chains:** an item that needs approval has an ordered list of up to 5 approvers, who must have the Approver role. A new request goes to *Pending approval*, and the approvers decide one after another.
  - Every approver must approve. One rejection ends the request as *Rejected*; it needs a reason, and the later steps are marked as not needed.
  - When the last approver approves, the request is routed like any other: to the item's fulfilment group, else its category's group.
- **No approver, no wait:** if an item names no approvers, or none of them is still an active Approver, the request is approved automatically. The ticket's history shows this, and the Catalog page flags these items. The request form says approval is needed only when someone can give it.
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
| Routed or moved to a group, nobody assigned | Everyone in that group; with nobody in it, its manager, or else whoever sorts new tickets |
| Raised or approved, and no rule routes it | The group that sorts new tickets; with nobody in it, managers and admins |
| Assigned to a person | That person |
| Approval needed | The approver whose turn it is, one step at a time |
| Public reply | The requester, or the assignee when the requester replies (and on a reopen) |
| Approved, resolved, closed (also auto-closed), rejected | The requester |
| Cancelled by its requester | The assignee, the approver whose turn it was, whoever had its open subtasks, and anyone else it affects |
| SLA at risk (80%) or breached | The assignment group's manager; without one, whoever sorts new tickets |

Nobody is emailed about their own change, inactive users get nothing, and work notes are never emailed. Each email says what happened in a line or two and links to the ticket (`APP_URL`, default `WEB_ORIGIN`).

How it's sent:
- **Outbox:** each change records its notifications through `@nestjs/outbox`, in the same transaction. A change that rolls back emails nobody, and a crash or Redis outage only delays the email.
- **Queue:** the outbox relay turns each notification into one BullMQ job per recipient on the `emails` queue. A worker (`@nestjs/mail`) sends each one, and retries for about 17 minutes. Refused addresses fail at once.
- **No duplicates:** the `sent_emails` table records each email by its key. A job that runs twice doesn't send twice, and a resend keeps the same `Message-ID`.
- **Development:** emails go to Mailpit through `SMTP_URL`; read them at http://localhost:8025. Use `MAIL_TRANSPORT=log` to log them instead. Tests use an in-memory mailbox.
- **Production:** set `SMTP_URL` (STARTTLS on 587), `MAIL_FROM` and `APP_URL`. Encryption is required unless `SMTP_STARTTLS` says otherwise; only a server on this machine and the pilot's Mailpit go without. Apply the outbox's schema on deploy with `npx @nestjs/outbox migrate`, next to the Drizzle migrations. `OUTBOX_RELAY=off` and `MAIL_WORKER=off` turn off handing on and sending in a process that shouldn't do them.
- Migration `0003_sent_emails` adds `sent_emails`. The outbox keeps its own tables in the `nest_outbox` schema.

### Automation rules

*Platform, Automation rules* (`/notification-rules`, admins only) tells people, changes the record, or both, when a record starts to meet conditions you choose: every P1 incident to the managers, a warranty that ends in the next 30 days to whoever has the asset, a ticket nobody has touched for 4 hours to its group.

- **What it watches:** incidents, service requests, subtasks, problems, changes, assets, companies, contacts or deals, with the same conditions as that list's *Filter*. No conditions means every new record. The form shows how many records meet them now. Employee records aren't offered: admins can't open them, and HR has its own reminders.
- **Who it tells:** people on the record (whoever it's assigned to, the requester, the owner, everyone in its group, the group's manager, whoever created it), people and groups you name, and everyone with a role. Each person hears only about records they can open, checked again as an email is sent. Unlike the emails above, the person who made the change hears too, if the rule tells them.
- **What it says:** a subject and a message, which can use `{{number}}`, `{{title}}`, `{{status}}` and `{{priority}}` where the table has them. It arrives by email, under the bell in the top bar, or both. Customers get the email only, without the priority or the rule's name.
- **How often:** once, when a record starts to meet the conditions; again only if it stops and later meets them. *Remind them* repeats it while the record still does. More than 5 records for one person in one check become a single notification that lists them.
- **Records that already meet the conditions** when a rule is made, turned on or gets new conditions aren't told about, unless you tick that box.
- **What it changes.** A rule can also assign the record, change its fields, or add a subtask or an activity, depending on the table. It makes the changes as the admin who last saved the rule, so it can do what that admin can and nothing more, and that admin isn't emailed about records it assigns to them. The record's history names the rule. A rule needs someone to tell or something to change; only one that tells people needs a subject.
- **Limits on changes:** 100 records in one check, and 5 changes a day to one record by one rule, so two rules can't push a record back and forth for ever. What a rule did is on its page for 90 days.
- *Send me a test* sends you, and nobody else, what it would say. *Told lately* on the rule shows who heard what.

Rules are checked every minute against what's stored, so it doesn't matter whether a record was changed on a page, by an import or by email. If a check fails (the module was turned off, or a field it uses was deleted), the rule's page says why and the other rules carry on. A workspace can have 50 rules. Config sets carry them, naming people by email and groups by name; one that changes records leaves them alone until an admin there saves it, and its page says so. A clone brings them switched off.

The bell shows the last 30, with how many are unread; it looks again every minute. Notifications are deleted after 90 days, and erasing a contact deletes the ones about them.

For developers: `src/notification-rules/`. `rule-tables.ts` says which people and words each table has, `RuleRecords` finds records through the lists' own `listWhere`, so access rules apply, and `RuleRunner` compares them with `notification_matches`. A check takes up to 1,000 records a rule; the ones with nobody to tell wait behind the rest. A BullMQ job runs it (`NOTIFICATION_RULES=off` to stop it). `RuleActionsService` makes the changes through each table's own service, so validation and access rules apply. Migrations `0046_notification_rules`, `0048_rule_turns` and `0049_rule_actions`.

### Webhooks

*Platform, Webhooks* (`/webhooks`, admins only) tells another system when a record is added or changed. Each webhook has an address and the tables it covers: the nine that automation rules cover, never employee records. A workspace can have 20.

FlowDesk sends a `POST` with JSON: `{id, event, at, workspace, record, action, changes, by}`, where `record` holds its Sys ID, number, main words and `url`. Anything in the 200s counts as received. It waits 10 seconds, doesn't follow redirects, and tries again after 1, 5, 30 and 120 minutes. After 3 days of nothing but failures the webhook is switched off, and its page says why. Its messages stay on that page for 30 days, with *Send again*.

**Check that a message is from FlowDesk.** The secret is shown once, when the webhook is made. Each message has the headers `X-FlowDesk-Event`, `X-FlowDesk-Delivery` and `X-FlowDesk-Signature: t=<seconds>,v1=<hex>`. The hex is the HMAC-SHA256, with that secret, of `<seconds>.<body>`, using the body exactly as it arrived:

```js
const [t, v1] = header.split(',').map((part) => part.slice(part.indexOf('=') + 1));
const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
const genuine = v1.length === expected.length && timingSafeEqual(Buffer.from(v1), Buffer.from(expected)) && Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

A message can arrive twice, or after a newer one: use `X-FlowDesk-Delivery` to skip repeats and `at` for the order.

Addresses must be `https://` and may not be on this machine or a private network. `WEBHOOK_PRIVATE_HOSTS=on` allows private ones, over plain `http://` too; leave it off where strangers can make workspaces. `SECRETS_KEY` must be set, because secrets are stored encrypted. `WEBHOOKS=off` stops sending. Clones and config sets don't carry webhooks. `src/webhooks/`, `src/connections/outbound.ts`, migration `0050_webhooks`.

### REST requests

*Platform, REST requests* (`/rest-requests`, admins only) calls another system's API from here and shows what it answers. Webhooks tell a system that something happened; a REST request asks it for something, in the form that system wants.

1. **The request** is the system: its address, how to sign in (nothing, a user name and password, a bearer token, or a key in a header) and headers sent every time.
2. **Its HTTP methods** are the calls: `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD`, with a path, query values, headers and a body as JSON, form fields or plain text.
3. **`{{words}}`** go wherever a value changes from call to call, such as `/users/{{id}}`. What's filled in is escaped for where it lands, so it can't change the address or add fields to a body. In JSON, put quotes around a word that holds text.
4. ***Send*** on a method's page makes the call for real and shows the status, the time, the headers and the body.

**From a rule.** An automation rule can send one about each record that starts to meet its conditions (*Call another system*). Each word gets fixed text or the record's own `{{number}}`, `{{title}}`, `{{status}}` or `{{priority}}`. On incidents and service requests, *Add the answer to the ticket as a work note* puts the reply in front of the desk. Rules send within about 10 seconds, up to 5 at a time for one workspace. A call that fails isn't sent again, because it may have got there: the request's page says how it went.

**What's kept.** The password, token or key is encrypted with `SECRETS_KEY`, which must be set, and never shown again; it's blanked out if the answer repeats it. Changing the address to another server, or the kind of sign-in, asks for it again. *Latest calls* keeps when, who or which rule, the status and any error for 30 days, not what was sent or came back.

**Limits.** A workspace can have 50 requests with 40 methods each. A call waits 15 seconds, reads 512 KB of the answer and doesn't follow redirects. Addresses must be `https://` and may not be on this machine or a private network. `REST_PRIVATE_HOSTS=on` allows private ones, over plain `http://` too; leave it off where strangers can make workspaces, since the answer is shown to whoever sends. `REST_REQUESTS=off` stops rules sending; the *Send* button still works. A method that a rule uses can't be deleted. Clones leave requests behind, and rules in them send none. A config set carries a rule's request by name: make one with the same name there first. `src/rest-requests/`, migration `0053_rest_requests`.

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

The *Service desk* dashboard at `/dashboards/main` shows the work as it stands and how the desk is doing. Every figure links to the tickets behind it. Widgets can be moved and resized, and the layout is kept per user. The date range counts tickets *opened* in it.

**Workload:**
- tickets assigned to you, unassigned in your groups, and P1/P2
- open tickets at each stage of the flow, by priority and by group
- the latest tickets
- approvals waiting, for approvers

**Performance** (agents, managers and admins only):
- **Opened and resolved:** per day, per week past two months, or per month past a year. Days start at midnight in `REPORT_TIME_ZONE` (default `Asia/Kolkata`). Below it: how long resolution took, counting all hours.
- **SLA performance:** for first response and for resolution, how many clocks were met, breached or are still running, and the share met.
- **Needs attention now:** open tickets whose clock is still running and has passed its warning (at risk) or its target (breached). Two links open them in the ticket list.

**The other ready-made dashboards.** The menu beside a dashboard's name switches between them, and each has its own address, `/dashboards/<id>`:
- **CRM** (`crm`): open deals and their worth, the pipeline, the forecast, the win rate, what closes next, follow-ups and customers waiting for an answer. For people who see customers.
- **HR** (`hr`): leave left, time off, payslips and attendance for everyone with an employee record. Managers also see who is away and their openings; HR also sees headcount, newest people, probations ending, corrections and payroll. Shown when HR is on.
- **My work** (`me`): one person's own tickets, requests, subtasks, problems, changes, approvals, follow-ups, equipment, leave and pay, with their details. For everyone but customers.

A widget only shows what the person may already open. Each of these dashboards can be renamed, rearranged or deleted, and *Add back* in the same menu brings a deleted one back. *Add widget* offers every widget the person may use, on any dashboard.

**Homepage.** Everyone but customers chooses the page FlowDesk opens on:
- *Set homepage* in the account menu lists FlowDesk's own choice, your dashboards and the pages you can open
- *Use this page as homepage* in the account menu takes the page you're on, with its filters
- *Set as homepage* on a dashboard

It's kept per person (the `homepage` setting), and `/` and the logo at the desk lead there. If the page stops being available, the *Page not found* page offers another choice. Code: `dashboards.ts`, `homeWidgets.tsx`, `pages/Homepage.tsx`.

API:
- `GET /api/reports/summary?from=&to=`, for staff
- the ticket list takes `sla=at_risk` or `sla=breached`

### Reports people make

Anyone on the desk can make a report (`/reports`): a table, conditions, and either a list with the columns they pick or totals by a group. A report is private or shared with the desk. Whoever opens one sees only the records their own access allows, so two people can see different numbers. *Download CSV* gives the same rows.

A report can be emailed daily, on weekdays, weekly or monthly to up to 50 people, each getting it with their own access. An email has the first 50 rows and 8 columns, and links to the rest. Anyone who gets one can choose *Stop emailing me*. Employee records aren't offered. `REPORT_EMAILS=off` stops the emails. `src/saved-reports/`, migration `0051_saved_reports`.

## Testing and the pilot (ITSM-14)

**Tests.** `pnpm --filter api test` runs the unit tests and `pnpm --filter api test:e2e` the end-to-end suite (needs `pnpm infra:up`). Besides each feature's own tests:
- `permissions.e2e-spec.ts` calls every endpoint as each role (anonymous, requester, approver, agent, manager, admin) and checks who gets in. It also checks who sees whose ticket.
- `plan.e2e-spec.ts` checks the running SLA targets against the plan's P1 to P4 table.
- `account.e2e-spec.ts` covers changing your own password, admin resets, the sign-in limit and CSV import.

**Accounts.**
- **Own password:** everyone can change it (key icon, or the account menu), which signs out their other devices.
- **Password links:** a new account, an import or a reset emails the person a link to choose their password. It works once. *Forgot your password?* on the sign-in page sends one too, and answers the same whether or not the address has an account. All of this needs outgoing email.
- **Temporary passwords:** an admin can hand one over instead. Until its owner has changed it, the API refuses everything but changing it and signing out. A people admin can only send links, so they never know someone's password.
- **Two-step sign-in:** *account menu, Password and two-step sign-in* (`/account/password`) adds a code from an authenticator app, with ten recovery codes that work once each. The secret is encrypted with `SECRETS_KEY`, which must be set. On the *Workspace* page an admin who has it can ask it of admins, managers, HR and people admins, or of everyone: whoever it's asked of sets it up before doing anything else. If someone loses their phone and codes, an admin resets it on that person's page.
- **What a password change ends:** changing or resetting a password signs out the person's other devices and ends their access tokens.
- **Sign-in limit:** `SIGNIN_LIMIT` attempts a minute per person and address (10 by default), and `SIGNIN_IP_LIMIT` a minute per address across all accounts (60 by default), and `SIGNIN_ACCOUNT_LIMIT` per 15 minutes for one account from anywhere (30 by default). See *Plans and rate limits*.
- **Import:** *Users, Import people from a file* takes a CSV (`name,email,roles,group`). It checks the file first and creates everyone or no one. Each person is emailed a password link, or an admin takes temporary passwords, shown once.

**Pilot.** [docs/pilot.md](pilot.md) is the runbook. `compose.pilot.yml` runs the whole app on this PC for the office network: nginx serving the web app on port 80, the API, PostgreSQL, Redis, and Mailpit on `localhost:8026`. It reads `.env.pilot` (copy `.env.pilot.example`; never committed). The API migrates and seeds its database when it starts. New settings:
- `COOKIE_SECURE`, false only for plain HTTP
- `SMTP_URL` and `SMTP_STARTTLS`: the mail server; emails go to Mailpit while `SMTP_URL` is empty
- `TRUST_PROXY`
- `SIGNIN_LIMIT`

Migration `0005_password_change_required`.

## Access by role, portal and records

**Access by role** became **access control rules** in the next change; see below.

**Themes.** *Theme* in the account menu offers Light, Sand, Sage, Dark, Graphite, Forest, Plum, High contrast and *Match device*, which follows the computer's own light or dark setting and is what everyone starts with. The choice is kept in the browser, so it applies to every portal and tab there. A theme changes surfaces and the accent; red, amber and teal keep their meaning in all of them. To add one: a `[data-palette='…']` block in `index.css`, its name in `theme.ts`, and the same name in the list in `index.html`.

**Your own themes.** *Make your own* under *Theme* (`/account/themes`) makes a theme from three colours: the background, cards and menus, and buttons and links. It can start from any theme FlowDesk comes with, and shows a preview. FlowDesk works out the other colours, and moves a chosen one where text couldn't be read on it, saying so. Each person can keep 12, saved with their settings (`themes`), so they're listed on every computer they sign in on; which theme is in use is still kept per browser. Customers can't make themes, as they have no settings to keep one in, but can use the others. `customTheme.ts` does the working out.

**From a person to their work.** An account's page links to the tickets they raised or have, their assets, companies and deals, and a customer's to their contact. The owner, requester, assignee or account on a ticket, asset, company, deal or contact links back to that page, for those who can open it.

**Availability.** The account menu (top right: name, status, theme, password, sign out) sets your status: available, busy, away or offline (`PATCH /api/me`). It shows next to people on the users and group pages.

**Separate lists and forms.** Users, groups, categories and catalog items each have a list (`/users`) and a record page (`/users/:id`, `/users/new`), linked both ways with *Related* links. A group's page adds and removes members. `/incidents` and `/requests` are separate lists with separate forms (`/incidents/new`, `/requests/new`); old `/tickets/new` links redirect.

**Portal.** People without a staff role always see the self-service portal: report an incident, request a catalog item, follow their tickets, read help articles. Staff can open it at `/portal`.

**Dashboard.** In edit mode every widget has an edit button: rename a built-in widget, or turn it into your own widget with a different filter, in the same place.

Migration `0007_availability_and_access`.

## Access control, SLA definitions and list columns

**Access control.** *Administration, Access control* (`/acl`, admins only) lists rules. A rule names a table, an operation (read, create or write), optionally one field, the roles it's for (none ticked means everyone), and for incidents and requests which records: every record, raised by or for them, in their groups, assigned to them, or in their approval chain. A deal's rule can be for every deal or only those they own.
**Roles.** Tick them on a person's page. They add up: someone with two roles may do what either allows.

| Role | What it opens |
| --- | --- |
| Agent | Tickets, subtasks, help articles, and companies and contacts. Not problems, changes or assets |
| Manager | Every desk module, and SLA escalations |
| Viewer | Reads every desk module and the reports, and changes nothing. Not deals |
| Problem manager | Problems, and reads the incidents behind them, to link them |
| Change manager | Changes, and *Change setup*: boards, templates and blackout windows. Reads assets |
| Asset manager | Assets and asset classes |
| Knowledge editor | Writes, publishes and archives help articles |
| Desk setup | Catalog, categories, groups, SLA definitions, and the status page's services and notices |
| People admin | Adds people, edits them, sends password links, and gives the everyday roles (requester, agent, approver, knowledge editor, list editor, sales) and those they have. Can't change admins, HR, or anyone with a wider role |
| Sales manager | Everyone's deals and the deal stages, once the CRM is on |

- The roles from *Viewer* to *People admin* give someone the desk with only their modules in the menu. Tickets are still assigned to agents, managers and admins only. Someone who should also raise tickets needs *Requester* as well.
- Problem, change and asset managers can be in groups, and a group's problems and changes go only to members who may work them. A change manager in the board's group approves changes; so do the group's agents, who then see the changes they decide on.
- **People admins** can't change the account of an admin or of someone in HR, make anyone an admin, or change their own roles. That is fixed in the code (`users/account-limits.ts`) and holds for anyone who isn't an admin, whatever the access rules say. It keeps the role from being a way to become an admin.
- When a problem manager resolves a problem, its open incidents stay open, and the page lists them, unless they may also work those tickets.

**Rules.**
- Someone may do something when any active rule for that table and operation names one of their roles and its condition holds for the record. With no rule, nobody can.
- **Field rules** narrow one field. Once a field has a rule, only the people its rules let in may use it, and they still need the record rule. Ticket fields: priority, category, assignment group and assignee (write), work notes (read and write), and raising a ticket for someone else (create). Users: roles (write).
- Incidents and service requests have their own rules, so each type of ticket can be opened up or closed down on its own.
- A few built-in rules can't be changed or deleted: admins manage users and their roles, so nobody is locked out, and everyone reads categories and the catalog, which the ticket forms need. *Reset to defaults* puts the starting rules back.
- The API checks the rules in every policy and in the ticket list's query (`AccessService`). `/api/me` carries a per-table summary that the web app uses to show only what someone can open; the ticket page gets which fields they may change. `GET`/`POST /api/acl-rules`, `PATCH`/`DELETE /api/acl-rules/:id`, `POST /api/acl-rules/reset`; each change is in the audit trail.

**SLA definitions.** *SLA definitions* (`/slas`) lists the targets per priority and ticket type, with how many clocks are running on each; a definition's page has its settings and its ticket clocks as a related list. A definition for incidents or requests only wins over one for both. One active definition per priority and type. Changes apply to new tickets; open tickets keep their targets. Admins create and change them; staff read them (the `slas` table in access control).

**Ticket SLAs.** *Ticket SLAs* (`/ticket-slas`) lists every clock, filtered by stage, clock and ticket type, and only for tickets the person can read. `GET /api/sla-definitions`, `GET /api/ticket-slas`.

**List columns.** Every list has a *Columns* button for people with the **List editor** role: tick and order the columns, then *Save for everyone*, or go back to the defaults. Each list keeps its own layout (incidents, requests, users and so on). Nobody has the role at first: an admin adds it on the user's page. Being an admin isn't enough. Record lists offer all of their table's fields, such as *Description*, *On hold reason*, *Created by* and *Sys ID*, apart from the class fields of assets and the answers on requests; long text shows its first 300 characters. On tickets the extra ones are only for the desk: requesters and customers don't get them. *Problem*, *Company* and *Contact* need read access to those tables, and a problem's *Knowledge article* is for people who write articles, since it may be a draft. `GET /api/list-layouts`, `PUT`/`DELETE /api/list-layouts/:list`. A list with no records still shows its columns, with a line underneath saying so.

Every table of records works the same way, on every page: click a column's name to sort, right-click it to group by it, and press *Filter* to narrow the rows by any column. That includes the setup and HR tables: config sets and their changes, connections and pull keys, imports, system logs, support emails, the time report, deals by stage, people, attendance, leave balances and the leave report, the payroll file, payroll months and their payslips.

- **HR lists** need both roles. Someone with only *List editor* can't open payroll or another person's leave, so give the role to a person in HR to have those tables arranged.
- **People** keeps two layouts: the directory everyone sees, and the list with employment details for HR and managers. HR can also show *Employment type*, *Probation ends* and *Last day*. Filtering on employment details works only for HR, and for managers within *My team*.
- **Button columns** (*Remove*, *Undo*, *Retrieve*) can be moved but not hidden.
- **Without a Columns button:** the lines of a payslip, the leave calendar, a field's state rules, matching columns during an import, plan limits and the forecast's breakdown. They are forms or sums, not lists of records.

**How pages are laid out.** Every page starts with the same header: a link back, the title, a line about it, its buttons on the right and related pages below. Lists and records use the full width, setup pages are narrower and forms narrower still. The home pages have their own headings.

Migrations `0008_acl_rules_sla_definitions_list_layouts` (new tables; the SLA policies get names) and `0009_drop_table_access` (removes the old role × table grid). Back up before applying them to the pilot.

Migration `0045_module_roles` adds the roles from *Viewer* to *Sales manager* with their rules, to every workspace. It also takes agents out of the default rules for problems, changes and assets, so **agents lose those modules until someone gives them the role**. A rule an admin has edited keeps its roles.

## Menu sections

**Your own sections in the menu.** *Platform, Menu sections* (`/menu`, admins only) adds sections to the *Modules* menu, below FlowDesk's own. Give a section a name and up to 30 topics. Each topic is a name and where it leads: a FlowDesk page picked from a list, or any address, such as a filtered list (`/tickets?status=`) or a website, which opens in a new tab. Arrows change the order of sections and of topics. There can be 20 sections.

- **Who sees it:** everyone at the service desk, or only the roles you tick. Admins see every section. A topic doesn't give access: someone who can't open its page gets *Page not found*. The self-service portal, the CRM, the employee portal and the HR portal have bars of their own, without these sections.
- **Addresses** start with `/`, `https://` or `http://`. Anything else is refused, `javascript:` included, also when a config set brings it.
- FlowDesk's own sections can't be changed. These topics aren't AgentDesk's *Topics*, which are guided chats.
- Changes are recorded in config sets and the audit trail, and clones carry the sections.

`GET /api/menu-sections` (your own menu), `GET /api/menu-sections/all`, `POST`, `PATCH`/`DELETE /api/menu-sections/:id`, `PUT /api/menu-sections/order`, in `src/menu/`. Migration `0044_menu_sections` adds a table. Back up before applying it.

## Subtasks, and tables and fields

**Subtasks.** An incident or request being worked can be split into subtasks (*New subtask* on the ticket), each handed to any assignment group and, optionally, one of its members. They're numbered `TASK0001001` and onwards, listed under the ticket and in *Service desk, Subtasks* (`/subtasks`: open, closed or all, by queue). A subtask goes Open, In progress, On hold, then Complete (with a note) or Cancelled (with a reason). The parent can't be resolved while any subtask is open: its Resolve button says which ones are left, and the API refuses with 409. Subtask changes are on the subtask's history, and adding, closing or reopening one is on the parent's. Access rules cover the `subtasks` table like the others: staff can read, add and change them by default. `POST /api/tickets/:ref/subtasks`, `GET /api/subtasks`, `GET`/`PATCH /api/subtasks/:ref`, `POST /api/subtasks/:ref/transitions`, `GET /api/subtasks/:ref/activity`.

**Tables and fields.** *Administration, Tables and fields* (`/tables`, admins only) shapes every table: incidents, requests, subtasks, problems, changes, assets, companies, contacts, deals, users, groups, categories, catalog items, knowledge articles and SLA definitions.
- **Every field is listed**, with its type and whether it's built in or added. Number and Sys ID come first, then the fields you can set, then the ones FlowDesk keeps itself (status, dates, who created it and so on), which have no settings. Left out are the workspace's id, passwords and the `custom` store. `field-catalog.spec.ts` fails when a database column is missing from the page.
- **Add a column**: text, long text, number, date, yes or no, or a choice from a list, with optional help text. It shows on the table's forms, and as a column a list editor can add to its list. Added columns are stored in each record's `custom` values under `u_<name>`.
- **Available, mandatory, hidden.** Any field that isn't the record's title-like core (title, priority, name and so on) can be switched off, made mandatory or hidden. Off removes it from forms and lists and never asks for it, keeping values already saved. Mandatory beats hidden.
- **By state.** For tables with states (tickets, subtasks, articles) each state can say otherwise, for example *Asset tag mandatory when resolved*. A state's rule applies when a record moves into it and while it stays there; the API checks it, so it holds outside the forms too.
- Hidden is about tidy forms, not security: to keep a field from someone, use an access control rule. Columns can't be deleted, only switched off, so their values stay in the audit trail. `GET /api/tables`, `POST /api/tables/:table/fields`, `PATCH /api/tables/:table/fields/:key`.

Migration `0010_subtasks_and_table_fields` adds both, the subtask access rules and an empty `custom` value on every table. Back up before applying it to the pilot.

## Exporting data

Every list has **Export** (CSV, XML or JSON): incidents, requests, subtasks, problems, changes, assets, companies, contacts, deals, users, groups, categories, the catalog, knowledge and SLA definitions. The API is `GET /api/export/<table>?format=csv|xml|json`, with the list's own filters for tickets and subtasks (`status`, `priority`, `q`, `group`, `assignee`, `from`, `to`…).

- **What's in it:** what the person may see, nothing more. Tickets and subtasks use their list's filters and the access rules' read conditions (`listWhere` in each service). Requesters export only their own tickets. Only admins export people, and passwords or sign-in details never leave. Group members are left out for anyone who can't read users. Knowledge readers get published articles only.
- **Columns:** the built-in fields, then every active added field. References are readable: people by email, groups and categories by name, a subtask's parent by number. `sys_id` holds the row's id, so a file can come back in as updates once import exists.
- **Formats** (`src/data-transfer/formats.ts`):
  - CSV is UTF-8 with a byte-order mark (so Excel reads it correctly), with labels as headers. A cell starting with `=`, `+`, `-`, `@` or tab gets a leading `'`, so spreadsheets don't run it as a formula.
  - XML has one `<row>` per record and one element per column key; lists are `<item>`s.
  - JSON carries `columns` and `rows`.
- **Size:** up to 10,000 rows per export. A bigger view is refused with a request to narrow the filter. Cloning (planned, see [design/instance-transfer.md](design/instance-transfer.md)) is for whole workspaces.

## Importing data

**Administration → Import data** (`/import`) brings a CSV or XML file into incidents, service requests, problems, changes, assets, companies, contacts, groups, categories or knowledge articles. People have their own import (`/users/import`), which hands out temporary passwords.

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
- what's recorded: groups, categories, catalog items and their approvers, SLA definitions, fields and field rules, access rules, list layouts, topics, menu sections and automation rules;
- where it goes: your *current* set, shown in the top bar as "Config set: …". With none chosen, changes go to the workspace's **Default** set, so nothing is lost;
- one entry per record: editing a record again replaces its entry with the latest state.

Entries are portable snapshots: references are written by name or email, never by id. A topic's "create request" block names its catalog item.

Every service that writes these tables calls `ConfigRecorder` in the same transaction as its write. `src/config-sets/recording.spec.ts` fails if a file writes a setup table without calling it.

**Moving a set:**
1. **Mark it complete.** A complete set is frozen; *Reopen as a copy* starts a new one from it. A set marked *Ignore* is kept but never exported. Entries can be moved to another set, or removed from one.
2. **Export** it as a `.configset.json` file. Records the set points at but doesn't carry come along as they are now, "included because" the record that needs them (a group a category routes to, for example).
3. **Retrieve** the file on the other instance. Nothing changes yet.
4. **Preview.** Each entry shows create, update, delete, no change, **conflict** (changed on both sides, or here already with different settings), **missing reference** (points at someone or something that isn't here) or **can't be applied**. A conflict needs a choice: take the set's version, or skip it. A missing or failing row must be skipped.
5. **Commit.** The changes are applied in one transaction, in dependency order (groups, categories, catalog, SLAs, fields, access rules, layouts, topics, menu sections, automation rules), through each screen's own validation. The commit is recorded in the committer's current set, so a set can move test → staging → production.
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
- **Backup first.** In the same transaction, FlowDesk saves the workspace as it is to an encrypted clone file on the server, so it needs `SECRETS_KEY` set. The backup is kept for 7 days, then deleted by an hourly job (`clone-backups` queue); if its file can't be deleted, the job logs why and tries again.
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
- the background job and the command-line clone for very large workspaces (files are capped at 100 MB, 256 MB unpacked, and handled in memory, one at a time);
- an `instance_admin` permission of its own.

The API is `GET /api/clones/export?mode=test|move&maskText=true|false`, `POST /api/clones/restore` (multipart: `file`, `name`, `trust`, and `adminName`, `adminEmail`, `adminPassword` for a test copy), `GET /api/clones/status`, `POST /api/clones/refresh` (multipart: `file`, `confirm`, `trust`, `keepAdmins`, `keepAgentKeys`, `keepBranding`), `GET /api/clones/backups` and `POST /api/clones/backups/:id/undo` (`{ confirm }`).

## Pulling from another FlowDesk

**Administration → Connections** (`/connections`, admins only) moves config sets and clones between two FlowDesks without downloading and uploading files. The side with the data makes a key; the side that wants it uses the key.

**1. Make a pull key** where the data is, under *Let another FlowDesk pull from here*. You choose what it opens, and that can't be changed later:

| The key is for | What it opens | Longest it can last |
|---|---|---|
| Config sets | The complete config sets made in this workspace | 30 days |
| Copy to test with | The whole workspace, people masked, and ticket text blanked too if you tick it | 7 days |
| Move to another server | The whole workspace, passwords included; needs `TRANSFER_KEY` on both servers | 1 day |

The key is shown once. It stops working when it expires, when it's removed, or when whoever made it is no longer an active admin. The list shows when each key was last used, and every pull is in the audit log under the key's name.

**2. Connect** where you want the data, under *Pull from another FlowDesk*: a name, the other side's address and the key.

**3. Pull**, from the connection's page:
- **Config sets:** the sets marked Complete there, and whether you already have them. *Retrieve* works like uploading the file: preview it, then commit it.
- **A clone:** *Make a new workspace from it* or *Refresh this workspace from it*, with the same choices, checks, backup and undo as with a file. The copy is made when you start, so it's always up to date.

*I trust this FlowDesk* is needed when the two servers don't share a `TRANSFER_KEY`, as with files.

**On the server that pulls** (`src/connections/`):
- `SECRETS_KEY` must be set: keys are stored encrypted. The source keeps only a hash of each.
- Addresses must be `https://`, and may not be on this machine or a private network. `PULL_PRIVATE_HOSTS=on` allows private ones, over plain `http://` too. Leave it off where strangers can make workspaces, or they could probe your network.
- Redirects aren't followed, the address that was checked is the one connected to, and answers are capped in size and time (100 MB and 10 minutes for a clone).
- A proxy in front of either server must allow slow answers on `/api/pull` and `/api/connections`: the source builds the whole copy before it sends any. `docker/nginx.conf` allows 20 minutes.

**Not built yet:** pulling on a schedule. A clone still has to fit in 100 MB.

The API is `/api/pull-keys` and `/api/connections` for admins, and `/api/pull` (`GET /`, `/config-sets`, `/config-sets/:id`, `POST /clone`) for the other server, with the key in `Authorization: Bearer`. Those four count against `LINK_LIMIT` per address, and a key starts a clone at most every 30 seconds. Migration `0034_direct_pull` adds `pull_keys` and `connections`; clones never carry either.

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

Sign-in, sign-up and password changes are limited apart from plans: `SIGNIN_LIMIT` a minute per person and address, `SIGNIN_IP_LIMIT` a minute per address, and `SIGNIN_ACCOUNT_LIMIT` per 15 minutes for one account.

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

**Access tokens and the MCP server.** Anyone can connect an AI assistant (*account menu, Connect an AI assistant*, `/account/tokens`). A token is `fd_…`, shown once, stored as a hash, read-only or read-write, and expires after 7, 30, 90 or 365 days, or as soon as its owner's password changes. An admin sees and revokes a person's tokens on that person's page. It opens `POST /api/mcp` (Streamable HTTP) and nothing else; the session cookie doesn't open the MCP server. Its tools, all run as the token's person through the same services and access rules: `search_articles`, `read_article`, `list_tickets`, `get_ticket`, `create_ticket`, `add_comment`, `change_status`. A read-only token is refused the last three. `GET`/`POST /api/tokens`, `DELETE /api/tokens/:id`.

**AI agents.** *Administration, AI agents* (`/agents`, admins only) adds Claude, ChatGPT or Gemini with the workspace's own API key, encrypted with `SECRETS_KEY` (AES-256-GCM) and never sent back. Each agent gets the same tools as above, chosen one by one, extra instructions, and who may chat with it: everyone, staff only, or nobody. The chat button sits at the bottom right of the portal and the desk; the agent looks things up as the person chatting. It can't change anything itself: a ticket, comment or status change it suggests appears as a card with everything it would write, and happens only when the person clicks it (`POST /api/agents/:id/actions`), so text in a ticket can't make it act. *Check connection* makes one small call to test the key. `GET /api/agents/available`, `POST /api/agents/:id/chat`, `GET`/`POST /api/agents`, `GET`/`PATCH`/`DELETE /api/agents/:id`, `POST /api/agents/:id/check`.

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

**Find a page in the menu.** *Ctrl+/* (⌘/ on a Mac) opens a search popup on any desk page. It lists every topic of the *Modules* menu, your own sections included. Type any words from a topic's name or its section's, in any order (`change cal`). Up and down arrows pick one, *Enter* or a click opens it, and *Esc*, *Ctrl+/* again or a click outside closes the popup. The portals have no Modules menu, so the shortcut does nothing there.

**Portals open in a new tab.** Every link to the self-service portal, the CRM workspace, the employee portal, the HR portal or a customer's account opens it in a new browser tab, from the desk and from another portal, so what you were doing stays open. Links inside a portal, and the ones back to the service desk, stay in the same tab. Stars and history are shared between the tabs.

**Global search.** The search box in the desk's top bar, left of the Agent Panel button, finds tickets, subtasks, help articles and people by number, Sys ID, title or name. Results drop down grouped by type, a few each, and only ever include what you could find in that list yourself. *Ctrl+K* (⌘K on a Mac) jumps to it; arrow keys pick a result; Enter opens the full results page (`/search?q=`), or the record itself when you typed a number or Sys ID. `GET /api/search?q=&limit=` returns `exact` (the record a number or Sys ID names) and `groups`.

**Agent sessions.** Every conversation with an AI agent is recorded, from the Agent Panel and from AgentDesk alike: who, which agent, where (the panel or AgentDesk, and the page it was opened on), when it started and ended, every message, each tool the agent called (with what it was given and whether it was refused) and the tickets it raised. *Administration, AI, Agent sessions* (`/agent-sessions`, admins only) lists them; open one for its transcript. A session ends when the person starts a new conversation or leaves the page, or after an hour without a message. Sessions are deleted automatically 90 days after they started (an hourly job on the `agent-sessions` queue). Clones don't carry them. `GET /api/agent-sessions`, `GET /api/agent-sessions/:id`, `POST /api/agent-sessions/:id/end` (your own); chat sends `sessionId` and `page` and gets `sessionId` back.

Migration `0020_ticket_links_agent_sessions` adds the `ticket_links` and `agent_sessions` tables. Back up before applying it to the pilot.

## Condition filters and the task board

**Condition filters.** Every list has a *Filter* button beside *Columns*. It opens a row of three boxes, as in ServiceNow: a field, what to compare (*is*, *is not*, *contains*, *starts with*, *is one of*, *is empty*, *is more than*, *on*, *before*, *after*, *in the last* or *next N days*, *older* than some days or hours and the rest, depending on the field) and a value. *Add condition* adds another row, joined to the one before by *and* or *or*; an *or* binds to the condition just before it, so *Priority is P1 or Priority is P2 and Status is New* reads as (P1 or P2) and New. *Run filter* applies it. The filter then shows above the list as a breadcrumb: remove one part with its ×, click *Filtered* to change it, or *Clear filter*.

Ticket lists (incidents, requests, all tickets) and the subtasks list filter on the server, across every page, on their own fields (number, title, description, priority, status, category, requester, group, assignee, dates) and, on the incident, request and subtask lists, the columns admins added. The filter is in the address as an encoded query, ServiceNow's format (`?filter=priorityINP1,P2^status=new`), so a filtered list can be bookmarked or shared, and *Export* downloads exactly what it shows. `GET /api/tickets` and `GET /api/subtasks` take it as `filter` and refuse a field, operator or value they can't use with 400 saying which. Text compares without case; dates compare by the day they fall on in the workspace's time zone (`REPORT_TIME_ZONE`). Every other list filters the rows on screen by the text its columns show; that filter is your own and lasts while the browser tab is open.

**Task board.** *Service desk, Task board* (`/board`, staff) shows open work as cards in lanes. Choose incidents, service requests or subtasks; lanes by status or by priority; and whose work (your groups, yours, your groups' unassigned, or everything you can see), and narrow it with the same *Filter*. Each card shows its number, title, priority or status, who has it, and when it's due. Drag a card to another lane to change it: by status, only the lanes the ticket's own page would allow light up (*Start work*, *Put on hold*, *Resolve* and so on), and a move that needs a reason or a resolution note asks for it first. By priority, any open card moves between P1 and P4. A refused move puts the card back and says why. Each card's *Move to* menu does the same from the keyboard. The board loads the newest 100 cards of a view; filter to see the rest. Ticket and subtask list items now carry `moves`, the status changes you may make to each.

## Problem management

A **problem** is the cause behind one or more incidents. They're numbered `PRB0001001` and onwards, and listed under *Service desk, Problems* (`/problems`), with the same tabs, queues, filters, columns and export as the other lists. Raise one with *New problem*, or from an incident's page, which copies its title, description, priority and group and links it.

- **Status.** New, Investigating, Known error, Resolved, Closed (`src/problems/problem-workflow.ts`). Starting an investigation takes an unassigned problem, if you're in its group. *Mark as known error* needs a workaround, *Resolve* a resolution, and going back to Investigating a reason. A closed problem can't be changed.
- **Incidents.** An incident has at most one problem; a problem has any number of incidents. Link or unlink from either page. It takes write access to the problem and to that incident, and both histories record it. Staff see the problem and its workaround on the incident; requesters don't.
- **Known errors** keep the workaround as a knowledge article: a draft called *Known error: …*, linked both ways, for someone to edit and publish. There's one per problem, and it's only drafted when the person may create and change articles. Later changes to the workaround don't change the article.
- **Resolving** offers to resolve the open incidents too, with the same note. Each goes through the usual rules (subtasks, child tickets, required fields) and its requester is emailed. Any that can't be resolved stay open, and the page says why.
- **Dashboard.** The *Open problems* widget lists open problems, those with the most incidents first, and how many incidents each has.

Access rules cover the `problems` table: problem managers, managers and admins read, create and change them by default, and viewers read them. Problems can have added columns, are found by global search, and can be exported, imported (matched by number; status isn't imported) and cloned. `GET`/`POST /api/problems`, `GET`/`PATCH /api/problems/:ref`, `POST /api/problems/:ref/transitions` (`resolveIncidents: true` to resolve incidents too), `GET /api/problems/:ref/activity`, `POST /api/problems/:ref/incidents`, `DELETE /api/problems/:ref/incidents/:incident`, `PUT /api/tickets/:ref/problem`. Migration `0022_problems`.

## Change management

A **change** is planned work on a live service. They're numbered `CHG0001001` and onwards, and listed under *Service desk, Changes* (`/changes`). Raise one with *New change*, or from an incident, request or problem, which links it.

- **Type.** *Standard* changes follow an approved template, take its plans as they are and need no further approval. *Normal* changes go to the Change Advisory Board, *emergency* ones to the emergency board.
- **Status.** New, Assess, Authorize, Scheduled, Implement, Review, Closed (`src/changes/change-workflow.ts`). It can be cancelled, with a reason, from any of them until it's closed. Before it goes to a board or on the calendar it needs a window, an implementation plan and a backout plan. Finishing the work asks what was done, and closing asks what the review found and how it went.
- **Approval.** A board is a group, chosen under *Service setup, Change setup* (`/changes/setup`, admins only) with how many of its members have to approve: everyone, unless you set a number (one, for emergencies). All of them are asked at once, by email and in *Waiting for my approval*; whoever raised the change doesn't decide on it. One rejection sends it back to Assess with the reason. A change's plan and window can't be edited while a board looks at it or after: take it back to Assess, and the board is asked again. With no board chosen, changes are approved automatically and the history says so. With no emergency board, the Change Advisory Board decides.
- **Calendar.** `/changes/calendar` shows planned changes by week or month. Two changes in overlapping windows that name the same service are marked on the calendar and on both changes' pages. It's a warning and doesn't stop either. Services are free text, compared without regard to capitals; names used before are offered. Changes that are only New aren't compared yet.
- **Blackout windows** are set on the same setup page. A change whose window touches one needs an override reason before it can go to its board or be scheduled.
- **Links.** A change can be linked to any number of incidents, requests and problems, from either side. It takes write access to both, and both histories record it. Requesters don't see changes.

Access rules cover the `changes` table: change managers, managers and admins read, create and change them by default, and viewers read them. Members of a board can open the changes they're asked about either way. Changes can have added columns, are found by global search, and can be exported, imported (matched by number; a standard change needs its template's name; status isn't imported) and cloned, with boards, templates and blackouts. Boards, templates and blackouts aren't part of config sets.

`GET`/`POST /api/changes`, `GET`/`PATCH /api/changes/:ref`, `POST …/transitions`, `GET …/activity`, `GET`/`POST …/approvals`, `POST …/links`, `DELETE …/links/:record`, `GET /api/changes/linked/:record`, `GET /api/changes/calendar?from=&to=` (up to 100 days), and `/api/change-setup` for boards, templates and blackouts. Migration `0023_changes`.

## Assets

An **asset** is something the desk looks after: a laptop, a server, an application, a service. They're listed under *Service desk, Assets* (`/assets`); each has a tag, a name, a class, a status (in use, in stock, retired), and optionally an owner, a support group, a location and a serial number.

- **Tag.** Type your own (letters, digits, dots, dashes and underscores) or leave it empty for the next `AST0001001`. Tags are unique in a workspace, whatever their capitals.
- **Classes.** Laptop, Server, Application, Network device, Service and Other to start with. Admins change them, and the details each one records, under *Service setup, Asset classes* (`/asset-classes`). A class that's no longer offered keeps its assets. Fields for every asset, whatever its class, are added under *Tables and fields* as usual.
- **Relationships.** One asset *depends on*, *runs on* or *connects to* another. An asset's page lists both directions and draws what's within two steps of it (60 assets at most).
- **Tickets.** Incidents, requests, problems and changes can each name any number of assets, from either side. It takes write access to the ticket and read access to the asset. Both histories record it, and requesters don't see it. An asset's page shows the tickets about it that you may open.
- **Impact.** *Also affects* on a ticket or an asset lists whatever depends on it or runs on it, directly or through others (`src/assets/asset-graph.ts`). *Connects to* doesn't count, and retired assets aren't listed.

- **Labels.** *Print labels* on the list (`/assets/labels`) makes a label with a QR code, the tag and the name for each asset in the view, up to 500; *Print label* on an asset makes one. Choose A4 sheets of 24, 21 or 65, or a 62 × 29 mm roll, and how many labels on the first sheet are used already. Print at 100%, without margins. Scanning a label with a phone's camera opens the asset, after signing in. The code holds the address you print from, so print from the address phones can reach, not `localhost`.

Access rules cover the `assets` table: asset managers, managers and admins read, create and change them by default; viewers and change managers read them. Assets are found by global search (tag, name, serial number), copied by cloning, and can be exported and imported. An import matches by asset tag; each class's details are columns called `class_` and the detail's key. Relationships are exported but not imported. Asset classes aren't part of config sets.

`GET`/`POST /api/assets`, `GET`/`PATCH /api/assets/:ref` (Sys ID or tag), `GET …/activity`, `GET …/graph`, `POST …/relations`, `POST …/relations/remove`, `POST …/links`, `DELETE …/links/:record`, `GET /api/assets/linked/:record`, and `GET`/`POST /api/asset-classes`, `PUT /api/asset-classes/:id`. Migration `0024_assets`.

## Customers (CRM)

**Companies** and **contacts**: who the workspace supports or hopes to. Off by default; an admin turns it on under *Platform, Workspace*, "Keep companies, contacts and deals (CRM)" (`organisations.crm_enabled`). While it's off nobody has access to these tables whatever the rules say, because `AccessService` answers no for them: the menu, API, search, import and export all follow. Turning it off keeps the records.

To try it with sample customers in dev, run `pnpm --filter api db:samples`, then `pnpm --filter api db:samples:crm`: it turns the CRM on and adds companies, contacts, deals, follow-ups, tickets, time and assets, with someone in the Sales role. Meera Krishnan at Brightleaf Retail can sign in to the customer portal (`meera.krishnan@brightleaf.example`, with `SAMPLE_PASSWORD`). Each part is added once, and every customer's address ends in `.example`, so none can be real.

- **Companies** (`/crm/companies`) are numbered `ACC0001001`, with a status (prospect, customer, former customer), a website, email domains, an industry, an owner, an address and the company they're part of. Domains are stored bare (`acme.com`), and public ones such as gmail.com are refused (`src/crm/domains.ts`).
- **Contacts** (`/crm/contacts`) are people at a company. They can't sign in unless you give them the customer portal (below); one who also works here may be linked to their account. "Asked not to be emailed" and "not to be called" are notes for the desk: FlowDesk doesn't email contacts yet. Someone who changes jobs is marked as having left.
- **Duplicates** are warned about, never refused: a company with the same name or a shared domain, a contact with the same email. A new contact's address also suggests the company its domain belongs to.
- **Erasing.** An admin can erase a contact's personal data for good, from the record and its history. The row stays, nameless. Database backups, files exported earlier, and anything typed about them elsewhere (a ticket, a company's description) aren't touched, except activities with them, whose titles and notes are wiped.

Access rules cover the `companies` and `contacts` tables: staff read, create and change them by default. Both take custom fields, condition filters and global search. Imports match companies by name and contacts by email, or either by Sys ID; a contact's company must exist first, and a company's parent may be in the same file. A test clone masks contacts and clears their history; with the ticket text masked too, companies are renamed as well, and the history of tickets, assets and SLA definitions names none.

### Customers on tickets, assets, SLAs and time

With the CRM on, a ticket may be for a company and one of its contacts. Tickets without one are internal, and work as they always did.

- **Who sees it.** Company shows to people who may read companies, contact to people who may read contacts. Requesters never see either, in the ticket, its history, lists, filters or exports. Staff who may change the ticket and see the table may set it. A contact brings their company along; moving the ticket to another company drops a contact who works elsewhere.
- **Worked out from the requester** (`CustomersService.of`, `src/crm/customers.service.ts`), when a ticket's raised without a customer, by email, on the portal or by staff for someone else: first the contact linked to their account or with their email, then the company with their email's domain. Only when exactly one fits; public domains never do. The desk's own accounts are left out, as their tickets are internal. The history says when FlowDesk did the matching.
- **SLAs.** A definition can be only for chosen companies. For a ticket, one for its company beats one for everyone, then one for its type beats one for both. Companies that are part of a chosen one aren't included: add them too. Two active definitions can't cover the same priority, type and company (409, `src/sla/overlap.ts`). Changing a ticket's company moves its running clocks to that company's targets. While the CRM is off, definitions for companies apply to nobody.
- **Assets** may belong to a company, in the same way.
- **Time report** has a *By company* tab, and `company=` narrows any of its views.
- **A company's page** lists its tickets, assets and time, billable and in all, for this month, last month or all time. Agents see their own time there and that of groups they manage, as in the time report. A contact's page lists their tickets.
- **Import and export.** Tickets take a *Company* by name and a *Contact* by email, assets a *Company*. An empty cell on a new ticket means "work it out". Merging tickets keeps the customer of the one that goes on.
- **History** keeps a contact's Sys ID, not their name, so erasing them leaves no name behind.

`GET /api/tickets`, `/api/assets` and `/api/time/report` take `company=` (Sys ID or number), tickets also `contact=` (Sys ID). `POST`/`PATCH /api/tickets` take `company` and `contactId`, assets `company`, SLA definitions `companies`. Migration `0030_customer_tickets`.

`GET`/`POST /api/companies`, `GET /api/companies/similar`, `GET`/`PATCH /api/companies/:ref` (Sys ID or number), `GET …/activity`; the same for `/api/contacts/:id`, plus `POST /api/contacts/:id/erase`. Migration `0029_crm`.

### Deals and the pipeline

- **Sales people** have the `sales` role. On its own it gives a menu of deals, companies and contacts, a home page of their open deals, and nothing of the desk: no tickets, assets, time, reports or directory. They read, create and change companies and contacts, and work the deals they own. Someone who is also an agent, manager or admin keeps the desk's menu and home page. Give someone Requester as well for them to raise their own tickets in the portal.
- **Deals** (`/crm/deals`) are numbered `OPP0001001`, always with a company, and may have a contact there, a value, an expected close date and a description. By default managers and admins see every deal, sales people only their own (someone else's answers 404), and agents none. Those rules are ordinary access rules on the `deals` table, with the condition *Owned by them*, so an admin can change them.
- **Owners.** Whoever adds a deal owns it. Only someone who may change every deal can hand one to somebody else, and only to an active person who can see deals.
- **Stages** (`/crm/deal-stages`, admins) are New, Qualified, Proposal, Negotiation, Won and Lost to start with. Each has a chance of winning and is open, won or lost, which can't be changed later. A stage with deals in it, or the last of its kind, can't be deleted.
- **Pipeline** (`/crm/pipeline`) shows a lane for each stage with its number of deals and their value. Drag a card, or use its *Move to…* menu. It loads up to 100 open deals, those due soonest first, and the latest 20 that were won or lost; a lane with more links to the list.
- **Losing a deal** needs a reason. Opening it again clears the reason and the day it closed. Winning one doesn't change the company's status: do that on the company.
- **Money.** Values are exact decimals in one currency per workspace (*Platform, Workspace*; INR unless changed). Changing the currency relabels the amounts and converts nothing.

Deals take custom fields, condition filters, global search and export; there's no import. Clones carry deals and stages, and a test clone masks titles, descriptions, reasons and history. A clone file made before migration `0031_sales` restores without stages: an admin adds them before the first deal. Stages aren't part of config sets.

`GET`/`POST /api/deals`, `GET /api/deals/summary` (count and value by stage, with the list's filters), `GET /api/deals/owners`, `GET`/`PATCH /api/deals/:ref` (Sys ID or number), `GET …/activity`. The list takes `kind=` (open, won, lost), `stage=`, `owner=` (me, none or a Sys ID), `company=`, `contact=`, `closeBefore=` and `quiet=true`. `GET`/`POST /api/deal-stages`, `PUT /api/deal-stages/order`, `PATCH`/`DELETE /api/deal-stages/:id`. Migration `0031_sales` adds both tables, the role, the stages and the rules to every workspace. Back up before applying it to the pilot.

### Quotes and invoices

- **Billing settings** (`/crm/billing-settings`, admins) say who quotes and invoices are from: legal name, address, GSTIN, how to pay, terms, how long quotes stay open and customers have to pay, and what invoice numbers start with. An address is needed before the first invoice is issued.
- **Quotes** (`/crm/quotes`) are numbered `QUO0001001`. Start one from a deal, a company or the list; it fills in the customer from their last quote or invoice, or from the company. A quote is a draft, then sent, then accepted or declined. Only a draft can be changed; *Change it* makes a sent one a draft again. *Make an invoice* copies an accepted quote into a draft invoice.
- **Invoices** (`/crm/invoices`) have no number until they're issued. Then they get the next one of the financial year, such as `INV-2627-00001`, and today's date, and can't be changed: who they're from is kept as it was that day. Numbers have no gaps, and a cancelled invoice keeps its number. To correct one, cancel it and make another. One with payments can't be cancelled until they're removed.
- **Payments** are recorded by hand, in parts if need be, never more than is owed. An invoice paid in full becomes *Paid*. One past its due date shows as *Overdue*. FlowDesk doesn't take payments.
- **Tax.** With a GSTIN in the settings, invoices are titled *Tax invoice*, and the customer's state decides between CGST with SGST (or UTGST) and IGST. Without one, each line's tax is just *Tax*. Each line's tax is rounded to the paisa. FlowDesk doesn't register e-invoices (IRN), file returns or make credit notes: have an accountant check your first invoices.
- **Sending.** *Email it* sends the lines, totals and how to pay in the body of an email, with replies going to the address in the settings or to the sender. It refuses a contact marked *Asked not to be emailed*. For a PDF, choose *Print or save as PDF*.
- **Who may do what.** By default managers, sales managers and admins see, make and change all of them. Sales people make quotes, see and change their own, and see the invoices they own; one made from a deal belongs to the deal's owner. These are access rules on the `quotes` and `invoices` tables. Agents and customers see none.

Both have condition filters, search and export, with no import or custom fields. Erasing a contact removes their name and email from the quotes and invoices, which stay, made out to the company. A clone carries them; a test clone masks them and clears the billing settings. Automation rules, webhooks and reports don't cover them, and customers don't see them in the portal.

`GET`/`PATCH /api/billing/settings`. `GET`/`POST /api/billing/quotes`, `GET`/`PATCH …/:ref` (Sys ID or number), `GET …/activity`, `POST …/status`, `…/send`, `…/cancel`, `…/invoice`; the same for `/api/billing/invoices`, with `POST …/issue`, `POST …/payments` and `DELETE …/payments/:id` instead of `status` and `invoice`. Lists take `status=`, `late=true`, `owner=`, `company=` and `deal=`. `src/billing/`; amounts are exact integers in `amounts.ts`, never floats. Migration `0052_quotes_invoices` adds the tables and the rules to every workspace. Back up before applying it to the pilot.

### Activities and follow-ups

An **activity** is a call, meeting, email, note or task: done on a day, or still to do, with a due date if you like. Add one under *Activities* on a company, contact or deal. A company's page also shows those on its deals. Emails are only noted down: FlowDesk doesn't read or send them.

- **Who sees one** follows the record it's on: whoever may see the deal, or else the company, or else the contact. Someone else's deal hides its activities everywhere, the company's page included. Whoever may change the record can add to it. The activity's owner, whoever added it, and managers and admins can change or delete it.
- **Owners.** Only an active person who can see the record can be given one. When a deal gets a new owner, what the old one still had to do on it goes along.
- **Follow-ups** (`/crm/follow-ups`) lists what's still to do, overdue first: yours, or everyone's that you can see.
- **Reminders.** Every 15 minutes from 08:00 (`REPORT_TIME_ZONE`), a job emails each person what has become due, all in one email and once for each activity. Changing its day or owner reminds again. Nobody is emailed about something they set themselves for today or earlier. `FOLLOW_UP_REMINDERS=off` stops the job.

`GET`/`POST /api/activities`, `PATCH`/`DELETE /api/activities/:id`, `GET /api/activities/owners`. The list takes `deal=`, `company=`, `contact=`, `owner=` (me or a Sys ID), `state=` (open, done) and `overdue=true`. Clones carry activities, and a test clone that masks text blanks them. There's no import or export. Migration `0032_activities` adds the table. Back up before applying it to the pilot.

### Sales figures

Managers and admins get five more dashboard widgets with the CRM on; dashboards whose widgets were already chosen need them added with *Edit, Add widget*. Sales people see the same for their own deals on their home page. The dashboard's date range doesn't apply to them.

- **Forecast** for the calendar quarter (also the quarters of an April to March year): what was won in it, plus every open deal expected to close by its end, at value times its stage's chance of winning. A deal past its close date still counts. One without a close date doesn't, and the widget says how many there are.
- **Pipeline by stage:** the value of open deals, whenever they close.
- **Win rate:** of the deals won or lost in the last 90 days, the share won, by number.
- **Deals gone quiet:** open, with nothing changed on the deal and no activity done on it for more than 14 days. Planning a call doesn't count; making it does. *Gone quiet* on the deals list shows them all.
- **Overdue follow-ups:** everyone's, oldest first.

`GET /api/deals/figures`, from `DealsService.figures`.

### The CRM workspace

`/crm` is a workspace of its own for customers and deals, with its own bar: Home, Pipeline, Deals, Follow-ups, Customer requests, Companies and Contacts. Every page of it is under `/crm`: `/crm/deals`, `/crm/companies` and so on. The desk has the same pages about deals, companies, contacts, follow-ups, the pipeline and deal stages at addresses of its own (`/deals`, `/companies`), under *Customers* and *Create* in its menu, so nobody working there ends up in the CRM workspace. Links keep to the side they're on, and the desk's favorites, history and menu topics lead to the desk's pages (`apps/web/src/nav/addresses.ts`; pages use its `Link` in `nav/Link.tsx`). Sales people have the CRM workspace only, so a desk address takes them to the page there. Search results from the CRM bar, and tickets, open in the desk. The API's own addresses (`/api/deals`) are the same as ever. Staff who see customers get there from *Customers, CRM workspace* and back with *Service desk*. It's the only workspace sales people have, and where they land. The home page adds up the deals someone may see: their own for sales people, everyone's for staff.

*Customer requests* (`/crm/requests`) lists what customers sent from their portal. Whoever looks after the company also gets each one as a follow-up due that day, with the usual reminder email. A company nobody looks after has nobody to remind, so check the list. *Edit* a request to write the answer the customer reads, then mark it as done.

### The customer's account portal

A customer with portal access lands on `/customer`, apart from the support portal at `/portal`; each links to the other. They see:

- **Their details:** what you have on them and their company (website and address), who looks after them, and colleagues who also have the portal. They can't change any of it, but can ask for a correction.
- **Meetings and calls** you share. Tick *Show it in the customer's portal* on an activity, on a company, a contact or a deal. They see its kind, title and day, and the *Note for the customer*, never your notes. With a contact chosen only that contact sees it, otherwise everyone at the company who has the portal. Nothing is shared until you tick it.
- **Requests:** a question, sales, a meeting or a correction, up to 20 waiting at a time, with your answers. FlowDesk doesn't email them when you answer.

They never see deals, values, stages, notes, a company's status or description, or that a deal exists. `GET /api/crm-portal` and `POST /api/crm-portal/requests`, from `src/crm/crm-portal.service.ts`, which names every field a customer gets. Erasing a contact erases what they asked and the answers. Migration `0043_crm_portal` adds `shared`, `customer_note` and `asked` to activities; everything there before stays internal. Back up before applying it.

### Customer portal

A contact can be let in to a portal of their own, to raise and follow tickets. Nobody can until you say so, and everything that existed before is internal.

- **Letting someone in.** On the contact's page, *Customer portal, Let them sign in*. It takes someone who may change contacts and manage users: admins, unless the rules were changed. They need an email address. FlowDesk shows a temporary password once and doesn't email it: pass it on yourself. The same box gives a new password or ends access.
- **What they see.** Their account, above, and in the support portal the tickets they raised, those of their company that affect them, and, with *See every ticket raised at…* ticked, everyone's at their company. Tickets the desk raised about the company aren't shown. A colleague's ticket is read-only.
- **What they don't.** Work notes, history, who handles a ticket and in which group, priority, category, SLA, time, assets, custom fields, approvals, AgentDesk and AI assistants.
- **Marking things for customers.** Articles, catalog items, services and status notices each have *Customers can see it too*, shown while the CRM is on and off to start with. An article must also be published, and a catalog item shown in the catalog. A notice needs its own mark and at least one service marked too; its incident is never mentioned. Showing a notice later shows its earlier updates as well, so read them first.
- **When it ends.** Ending access, marking the contact as having left, erasing them or turning the CRM off stops them at their next click. Moving a contact to another company turns the company-wide view off.
- **By email.** While the CRM is on, someone unknown who writes to the support mailbox gets a customer account, not a requester's. It can't sign in until they have portal access.

**How it's kept shut.** Customers have the role `customer`, always alone, which can't be picked in user forms, imports, access rules or config sets. Access rules don't apply to them, not even one for everyone: what they can do is fixed in `src/access/customer-access.ts`. `CustomerGuard` refuses them every endpoint not marked `@OpenToCustomers()`, so **a new endpoint is closed to customers until you open it**, and tickets are answered field by field from `src/tickets/customer-view.ts`, so a new field stays internal too. `test/customer-portal.e2e-spec.ts` signs in as a customer and tries every route; opening one means adding it to the list there.

An email address has one account across all workspaces. Someone who already has an account with a password, here or in another workspace, can't be let in as a customer with the same address.

`PUT /api/contacts/:id/portal` (`{ companyTickets }`), `POST …/portal/password`, `DELETE …/portal`. Articles, catalog items, services and notices take `visibility` (`internal` or `customers`). Migration `0033_customer_portal` marks everything internal. Back up before applying it to the pilot.

## Employee records (HR)

Who works here: a directory for everyone inside, and a record of each employee that only they and HR see in full, and their leave. Off by default. The plan, and what comes later, is in [design/hrms-poa.md](design/hrms-poa.md).

**Use made-up people until the server has HTTPS.** Without it, home addresses and bank accounts cross the network unencrypted, and the pilot has none.

**Turning it on.** An admin ticks *Keep employee records (HR)* under *Platform, Workspace* and names the first person in HR. That can be done once: from then on only HR gives and takes the role, under *HR setup*. It needs `SECRETS_KEY` in the API's environment, as private details are encrypted with it. **Keep a copy of that key apart from the database backups: without it, private details can't be read again.** Turning HR off hides the records and keeps them.

To try it in dev, run `pnpm --filter api db:samples`, then `pnpm --filter api db:samples:hr`: 14 made-up employees in six departments, with Kavya Nair in HR (`SAMPLE_PASSWORD`). Whoever knows that password can open every record, so don't load them where real employees will go.

`pnpm --filter api db:samples:more` then fills the rest: problems, changes, service status, subtasks, linked assets, quotes and invoices, rules, reports, attendance, reviews, hiring and payroll. Its pay and tax rates are round figures, not the law’s, and its invoices are numbered `DEMO-…`: change the prefix in Billing settings before making real ones.

### HR in the desk, the employee portal and the HR portal

**In the desk.** Whoever uses the desk has the HR pages in the *Modules* menu, under *HR*: HR home, Directory, Organisation chart and their own details, leave, attendance, payslips and reviews, and what they answer for if they manage people. Someone who also has the HR role gets *HR work* too: adding employees, corrections, payroll, setup and the rest. These pages are under `/people` (`/people/home`, `/people/leave`, `/people/payroll`), and links in them stay in the desk.

**The employee portal.** `/employee` is where everyone inside looks after their own things while HR is on: Home, Leave, Attendance, Payslips, Reviews, My details and the People directory. Managers also have Team leave, Team attendance and Hiring. It opens from *HR, Employee portal* in the desk's menu, or *Employee portal* in the self-service portal's or the CRM's bar.

**The HR portal.** `/hr` is for people in HR only, for their work with everyone's records: People, Leave (requests, report and setup), Attendance, Hiring, Reviews, Payroll, Joining and leaving, and Setup. Someone in HR with no desk or sales role lands there when they sign in. Their own leave and payslips are in the employee portal, where they're an employee like any other, without HR's buttons.

**Links.** Each page belongs to one of the two, except those both need, such as the directory, which are in each (`/hr/people`, `/employee/people`) and keep you where you are. An address in the wrong one leads to the right one, so older emails and bookmarks under `/hr` still work: `/hr/leave` opens `/employee/leave`. For people without the desk, addresses under `/people` lead to them too (`apps/web/src/nav/addresses.ts`).

The employee portal's home shows what waits for you (leave, joining and leaving tasks, interviews), your leave left, time off and payslips. The HR portal's shows corrections and other work waiting for HR, and every HR page. A portal decides what's shown, not what's allowed: the API still does that, as in the table below.

### Who sees what

| | Everyone inside | The employee | Those above them | HR |
| --- | --- | --- | --- | --- |
| Name, job, department, location, manager, work email and phone | Yes | Yes | Yes | Yes |
| Type, status, joining, probation and last day | No | Yes | Yes | Yes |
| Date of birth, address, emergency contact, bank account, PAN, UAN | No | Yes | No | Yes |
| History of the record, and who opened the private details | No | Yes | No | Yes |

- **Admins are like everyone else here.** The access rules don't cover employee records, so no rule can open them. Admins can't give the HR role, nor reset the password of someone who has it. They can switch such an account off, except the last one. If an admin resets another employee's password, it shows in that employee's history.
- **Customers** see none of it, and AI assistants and access tokens can't reach it.
- People who have left, or haven't started yet, are out of the directory. HR still finds them, and managers see new team members before their first day.
- HR opening someone's private details is written in the history; so is which detail changed, but never its value.
- Someone with the server can still get in: they hold the key. Choose who that is with care.

### Working with it

- **People** (`/hr/people`, or `/people` in the desk) searches and filters the directory; *Organisation chart* shows who reports to whom. Reporting lines can't loop.
- **My details** (in the account menu) is a person's own record. They can't change it: they say what's wrong, and HR changes it and answers under *Corrections*.
- **An employee isn't an account.** Someone can have a record before they have an account and after it's switched off. Linking an account lets whoever signs in with it see the whole record, so check it's the right one.
- **From accounts to records.** *People, Add from accounts* (`/hr/people/from-accounts`) lists everyone who can sign in and has no record. HR ticks some and each gets a record with their name and email; where a record has that work email already, the account is linked to it instead. All or none. An account's page also has *Add an employee record*, for HR.
- **From a record to an account.** On *New user*, whoever adds people can pick an employee who has none; HR's link on the record, *Create an account*, opens the same page for those in HR who may add people. The account uses the work email on the record, and the person chooses the password from an emailed link: nobody who makes one can choose the address or know the password, because the account opens that person's private details. Only employees the directory shows can be picked, unless you're in HR. The record's history says who linked it.
- **Where they meet.** The Users list and each account's page show the employee record. For HR, the record links to the account and to the application the person was hired from. A record lists the assets in that person's name, for them, the people above them and HR.
- **Leaving.** HR sets the status to *Has left*, with the last working day. The account isn't switched off by this: an admin does that.
- **Import** takes a CSV file of up to 1,000 people and about 90 KB, checked first, all or none. Columns: `name` (the only one needed), `work_email`, `work_phone`, `job_title`, `department`, `location`, `manager` (a work email or `EMP` number, in this file or already here), `type`, `joined_on`, `probation_ends_on`, `date_of_birth`, `home_address`, `emergency_name`, `emergency_relation`, `emergency_phone`, `bank_holder`, `bank_name`, `bank_account`, `bank_ifsc`, `pan`, `uan`. New departments are added. People whose work email is on a record are left alone. Delete the file afterwards.

Employee records are kept out of clones, pulls, config sets, exports, global search and AI. A cloned workspace starts with HR off and nobody in it, and a workspace holding employee records can't be refreshed from a clone. Nothing deletes a record yet: retention is phase 3 of the plan.

### Leave

**Setting it up.** HR opens *Leave setup*. Do this in order:

1. Set the month the leave year starts in. It's January until you change it, and can't move once leave has been credited.
2. Add holidays to the calendar. Leave uses the same business calendars as SLAs, so a holiday also stops SLA clocks. A site with other days off gets a calendar of its own, chosen on each employee's record.
3. Add leave types. *Add the usual four* makes casual (12 days a year), sick (12), earned (15, keeping up to 30) and unpaid leave. **Those numbers are only a start: set your own policy's.**
4. Bring in what people had left, from a CSV file with `employee`, `leave_type` and `days`. Each balance can be brought in once.

| | Everyone inside | The employee | Those above them | HR |
| --- | --- | --- | --- | --- |
| Dates and type of leave | No | Yes | Yes | Yes |
| Balances | No | Yes | No | Yes |
| Reason, and the note with the answer | No | Yes | No | Yes |

- **Asking.** *My leave* shows what's left and counts the days before you send. Weekends and holidays inside the dates are free. A request can't overlap another or go over the balance, counting requests that are waiting. Leave across a year's end is taken from both years.
- **Deciding.** The direct manager is asked, by email and under *Leave requests*. While they're on approved leave, it goes to the stand-in they chose, or else to the next manager up; with nobody above, to HR. Anyone higher up and HR can answer instead, but never the person who asked. Declining needs a reason.
- **From the email.** *Approve* and *Decline* open a page that shows the request and asks to confirm, without signing in. A link works for 7 days, for one person and one answer. Emails say who and when, never the type or the reason. After three days without an answer, or the day before the leave starts, one reminder goes out.
- **Balances** are the sum of entries that are never changed: credited, taken, given back, lapsed, corrected. To put one right, HR adds a correction with a reason, on the employee's page. HR can't correct their own.
- **Credits** come all at once when the leave year starts, or a twelfth each month. Someone who joins part-way gets their share. When a new year starts, whatever is over the type's limit lapses.
- **HR can enter leave** for someone, which counts as approved, even past the balance.
- **The calendar** shows a month: your own leave, your team's, or everyone's for HR. The *Leave report* gives each person's year, also as CSV.

Not there yet: encashing leave, and leave counted in hours.

### Joining, leaving and documents

**Checklists** (HR, under *Checklists*) say what has to happen when someone joins or leaves, who does it and when, counted from the first or last day. Start with one of each and change them. HR starts one from the employee's page:

- HR, the manager and the employee each find theirs under *Joining and leaving tasks*, and get one email when a task is due. A manager's tasks go to HR when there's no manager who can sign in.
- IT's become subtasks of one request on the service desk, in HR's name. It gives the name, job, department, location, manager, day and, for a leaver, the assets to collect. It says nothing private, and not why someone leaves. The checklist ticks each off when the desk completes it.

**When someone leaves**, HR sets their last working day and *On notice*. Their page then shows HR and their managers what they still hold: assets, open tickets, subtasks and deals, groups, and the people who report to them. HR moves those people to someone else in one step; if one of them takes over, the others report to that person. The day after the last working day:

- The record changes to *Has left*, and their account is switched off and signed out everywhere. HR can turn this off under *HR setup*. Marking someone as left by hand does the same at once.
- The only admin or the only person in HR who can sign in keeps their account, and their history says so. Give someone else the role, then switch it off.
- If they come back, HR sets them to *Working here*, and an admin switches the account on.

**Documents** can be a PDF, image, text or Office file up to 10 MB. HR sees them all, the employee those HR shares, and managers and admins none. Employees can add identity papers, certificates and medical notes, which HR sees. Files are encrypted before they're stored. When HR opens one, the employee's history says so. HR gets one email a month before a document runs out.

**Deleting.** Set how long to keep records under *HR setup*, after asking whoever advises you on employment law. Until you do, nothing is listed. People who left longer ago are then listed there. FlowDesk never deletes one by itself: HR opens the record and types its number. The details, leave, documents and history go for good; HR's own log keeps the number, who deleted it and when. Backups made before still hold them, so delete those in time too.

### Attendance

Off until HR chooses the day it's kept from, under *Attendance setup*. **Tell people first.** It keeps when someone came in and left, never where from, and only they, those above them and HR see it.

- **Checking in.** *My attendance* has one button: *Check in*, then *Check out*. Once each a day; a night shift can be checked out the next morning, up to 16 hours later. Untick *People check in and out here* if it all comes from a door system.
- **From a file.** `employee`, `day`, `in` and `out`, one line for each person and day, up to 20,000 lines or 900 kB. A day in the file replaces the one here, so the same file can be brought in twice.
- **What a day was.** *Late* counts from the start of the day in the person's calendar, plus the minutes you allow. *Short* is less than a full day from coming in to leaving, breaks included. Weekends, holidays and approved leave are never absences, nor is today, or a day before someone joined. Half a day of leave with nothing recorded is half an absence.
- **Corrections.** People ask for a day to be corrected, with a reason; whoever decides their leave decides this, and HR can too. Nobody decides their own. HR can also set a day directly, for anyone but themselves. The history says so.
- **The month.** *Team attendance* adds up each person's days, hours, late and short days, leave and absences, also as CSV: a manager gets their team, HR everyone.

### Payroll file and payslips

For whoever runs payroll now, an accountant or a provider. HR only, under *Payroll file*.

- **Days to pay** are all the days of the month someone was employed, weekends too, less unpaid leave. Absences without leave come off as well if you tick that box; check attendance first.
- **What changed** names what's different this month (bank account, job title, last working day), never the old or new value.
- **The file** is a CSV. Tick the box to add bank account, PAN and UAN: each person's history then says who took theirs.
- **Payslips.** Add the PDFs that come back, each named with the employee number. If one doesn't fit, none are added. People get an email, without an amount, and find theirs on *My details*. Files are encrypted like other documents.

### Working out pay

Optional. FlowDesk works out what each person is paid and what's taken off. **It pays nobody and files nothing, and it comes with no rates.** Run it beside your payroll now for three months, and have an accountant check that both agree, before you rely on it.

1. **Payroll setup, parts of pay.** Basic pay, allowances, deductions of your own; for each, whether it's less for days not paid, taxable, and counts for PF and ESI.
2. **Payroll setup, rates.** PF, ESI, each state's professional tax and each income tax regime, from the official notice, with the day it starts. When one changes, add the new one: earlier months keep theirs.
3. **Each person's pay**, on their page under *Pay*, from the first of a month. Nobody sets their own. If they were paid earlier this tax year outside FlowDesk, enter that pay and its tax, or the year's tax will be wrong.
4. **Payroll, start the month.** Days to pay come from leave and attendance, as in the payroll file. Look at *To check* and at who was left out, and add what's only for this month, such as a bonus.
5. **Finish the month.** If leave, pay or a rate changed since it was worked out, FlowDesk works it out again and asks you to look first. Then the figures are locked, and everyone gets an email and sees their payslip under *My payslips*. A mistake found later is put right in a coming month.

**Files** for PF, ESI, professional tax, income tax and the bank are CSV figures to enter or check against, not in the format of any government site or bank.

**What it doesn't do:** surcharge (you're told who is over the limit you entered), gratuity, bonus or leave encashment rules, relief for arrears, HRA exemption, or a yearly tax certificate. Enter a monthly tax figure on someone's pay when their case needs one. The tax year is April to March.

**Who sees pay:** the person, and everyone with the HR role. Managers and admins never. Amounts are stored encrypted, and the history says who opened or changed someone's pay, without the amount.

### Goals and reviews

Seen by the person, everyone above them and HR; never colleagues.

- **Goals** are on each person's page. They, those above them and HR add and change them.
- **A round of reviews.** HR starts one under *Review rounds*: a name, the time it's about, two due dates, the questions and the ratings. Everyone who works here gets a review and an email. Check each person's manager first.
- **Two parts.** The person writes theirs, then their manager. Drafts are seen only by whoever writes them. Neither part can be changed once it's finished.
- **The employee reads the manager's part once it's finished**, and can answer. That says they've read it, not that they agree. Talk it over with them first.
- **No manager?** HR writes it, never for themselves. If a manager can't, change who the person reports to.
- Each side is reminded once, on the day their part is due. Closing a round stops all writing in it.
- What's written is stored encrypted. When HR opens a review, the person sees that in their history.

### Hiring

- **Openings.** HR adds each one and says who hires for it. That person sees its candidates and can add them, note things and plan interviews; they never see what's offered.
- **Candidates** are added by hand, with a CV. There's no public page to apply on, and FlowDesk sends candidates nothing: invitations, answers and offer letters are yours to send.
- **Interviews.** Interviewers get an email, and see the candidate's name and CV, not the notes, the contact details or what other interviewers thought. They say what they thought once, after the interview, and are reminded the next day.
- **Offers** are HR's. Once one is accepted, *Make them an employee* creates the record from the opening and moves the CV to it. Start the joining checklist there.
- **Deleting.** HR can delete a candidate for good at any time, also when they ask. Set how many months those turned down or withdrawn are kept, under *Openings*; until you do, they're kept. The history never names a deleted candidate; backups do until they're replaced.

### If nobody in HR can sign in

The last active person in HR can't be removed or switched off, but they can lose their password, and admins can't reset it. Someone with access to the server gives another person the role:

```powershell
pnpm --filter api hr:give someone@example.com
```

On the pilot, run it inside the API container:

```powershell
docker exec flowdesk-pilot-api-1 node dist/hr/give-hr-role.js someone@example.com
```

It's written in *HR setup, Changes here* as done on the server. Two people in HR avoids this.

### For developers

Everything is in `src/hr/`, under `/api/hr`. `EmployeesService.open()` decides how much of a record someone gets, and `HrPolicy.use` and `HrPolicy.manage` guard the routes. `hr-tables.spec.ts` fails if a table about employees is added without deciding whether it's cloned, or if code outside `src/hr` reads one; `test/hr.e2e-spec.ts` tries every route as an admin, a manager, a colleague, an agent and signed out. Migration `0035_hr_people` adds the tables and the role. Back up before applying it to the pilot.

Leave is in `src/hr/leave/`: `leave-days.ts` holds the counting rules without a database, and `LeaveService` the rest. HR's hourly round (`hr.jobs.ts`, `HR_JOBS=off` to stop it) credits leave and sends reminders; every step can run twice without harm. HR's emails are written in `hr-mails.ts`, so the notifications module never reads an HR table. Migration `0036_hr_leave`.

Joining and leaving is in `src/hr/people-moves/`, and files in `src/hr/documents/`, under `hr/` in the storage folder. They're encrypted with `SECRETS_KEY`, so a backup needs that key as well as the folder. Migration `0037_hr_joining_leaving`.

Attendance is in `src/hr/attendance/`; `attendance-days.ts` holds the rules without a database. Migration `0038_hr_attendance`.

Payroll is in `src/hr/pay/`. Migrations `0039_hr_payslips` and `0040_hr_payroll`. The sums are in `pay-math.ts`, without a database; its tests use made-up rates.

Goals and reviews are in `src/hr/reviews/`. Migration `0041_hr_reviews`. Hiring is in `src/hr/hiring/`. Migration `0042_hr_hiring`.

## Merging duplicate tickets

When two people report the same thing, open the duplicate and choose *Merge into…*, then pick the ticket that stays by number or title. Staff who can change both tickets may merge, and both must be of the same type.

- **The duplicate** is closed for good, with "Duplicate of INC…" as its resolution. Its SLA clocks stop, and approvals it was waiting for are skipped.
- **The surviving ticket** gets a copy of the conversation (replies, work notes and files, with their authors and dates, marked "From INC…"), and takes over subtasks and child tickets. It lists its duplicates as "Merged: INC…". Links to assets, problems and changes stay on the duplicate.
- **People.** The duplicate's requester, and anyone it affected, join the surviving ticket under *Also affected*. The requester gets one email saying where to follow it.
- **Guards.** A ticket can't be merged into itself, into one of its own duplicates, or into a closed or rejected ticket. If it still has open subtasks or child tickets, the surviving one must still be being worked. Merging a ticket that has duplicates of its own sends those along too.

**Also affected** can be used without merging: staff add people to a ticket from its side panel. Whoever is affected sees the ticket under *My tickets* in the portal, reads its public replies, can reply, and is emailed the desk's replies and when it's resolved or closed. They can't reopen it, and only the desk sees who else is on the list. They get in through the same access rule that lets people read the tickets they raised ("requested by me"), so removing that rule removes this too.

`POST /api/tickets/:ref/merge` (`{ into }`), `POST /api/tickets/:ref/affected` (`{ userId }`), `DELETE /api/tickets/:ref/affected/:userId`, and `GET /api/tickets?requester=involved`. Tables `ticket_merges` and `ticket_affected`, migration `0025_merge`.

## Time tracking

Under the conversation of an incident or request, and on every subtask, the desk has a *Time* box: *+15 min*, *+30 min* and *+1 h* log that much for today, and the form takes minutes, a date (today or up to a year back), a note and whether it's billable. *Start timer* starts your timer, one per person. It runs on the server, so it carries on when you close the page or move to another ticket, which then says where your timer is. *Stop and log* logs what it measured (at least a minute); *Discard* logs nothing. A timer left running for over a day has to be discarded, or stopped through the API with the minutes worked.

- **Totals.** A ticket shows its own time plus that of its subtasks, and how much of it the subtasks are. Time logged on a ticket that is later merged stays on that ticket.
- **Who.** Anyone on the desk who can change the ticket or subtask, until it's closed. Requesters see nothing of it, the total included.
- **Corrections.** You can edit or delete your own entries for 7 days after logging them. The manager of a group you're in can at any time, and so can admins. Every change is in the audit log (`time_entry`).
- **Asking for time.** *Modules > Workspace > Ask for time to be logged before a ticket can be resolved* holds back *Resolve* until somebody has logged time on the ticket or one of its subtasks. This counts for every way of resolving a ticket, problems and AI agents included.

*Modules > Time report* (`/time`) adds up the time between two days by group, agent, category or ticket, with the billable part. Subtasks count for their own group, and for their parent's category and ticket. Managers and admins see everyone's time, agents their own and that of people whose group they manage, always for tickets they may read. *Export* downloads the table shown as CSV, XML or JSON; `GET /api/export/time?format=csv&from=2026-12-01&to=2026-12-31` without `by` gives one row per entry.

`GET` and `POST /api/time/records/:ref` (`{ minutes, workDate, note, billable }`), `PATCH` and `DELETE /api/time/entries/:id`, `POST /api/time/timer` (`{ record }`), `POST /api/time/timer/stop`, `DELETE /api/time/timer`, `GET /api/time/report?by=group&from=&to=`. Tables `time_entries` and `timers`, migration `0026_time`.

## Service status page

*Modules > Service status* (`/status`, and *Service status* in the portal) tells everyone how the services they depend on are doing: operational, degraded, partial outage or major outage.

- **Services.** Admins list them under *Service setup > Services on the status page*: a name, a short description, their place in the list, and whether they're shown. A service's status is never set by hand. It's the worst that any open notice says about it, so it goes back to operational by itself when the last notice is resolved.
- **Notices.** The desk chooses *Post a notice*, or *Post a status notice* on an incident, which fills in the incident and its title. A notice has the affected services and how each one is, a title, a message, a start (now, or up to 30 days back; planned work belongs in a change) and optionally an incident. *Add an update* adds a timestamped message and can change how each service is, add another service, change the incident, or resolve the notice. A resolved notice stays closed: post a new one if the trouble comes back.
- **What people see.** While a notice is open, its title, status and latest message are shown on the portal's home page, above the *Report an incident* form, in AgentDesk and at the top of the desk's Agent Panel. The status page also has seven days of history per service, at the worst each day reached, and the notices that ended in that time. The desk can page back through all of them. Only the desk sees who wrote an update.
- **This is my problem too.** When a notice has an open incident, this button adds the person to that incident's *Also affected* list instead of raising another ticket: they can read and reply on it, and are emailed when it's resolved. Linking an incident therefore lets anyone who joins read its public side, so it takes write access to the incident. If the incident is merged into another, the notice follows.
- **AI agents** are told about open notices with every message, so they can say so before offering to raise a ticket, and can show the same button.
- **Emails.** *Email me* beside a service sends an email whenever its status changes: when a notice breaks it, makes it better or worse, or ends. Updates that change nothing aren't emailed, and nobody is emailed about their own notice.

Access rules: the tables *Services (status page)* (everyone reads, admins create and write) and *Status notices* (everyone reads, the desk creates and writes). Existing workspaces get these rules with the migration; a running API reads them when it restarts.

`GET /api/status`, `GET /api/status/notices/active`, `GET /api/status/notices/past?page=`, `POST /api/status/notices`, `PATCH /api/status/notices/:id`, `POST /api/status/notices/:id/updates` and `/affects-me`, `GET`/`POST /api/status/services`, `PUT /api/status/services/:id`, `PUT`/`DELETE /api/status/services/:id/subscription`. Tables `services`, `status_notices`, `notice_services`, `notice_updates` and `service_subscriptions`, migration `0027_status`.

## Approving by email

The email that asks someone to approve a service request has **Approve** and **Reject** buttons. Each opens a small page with the request's number, title, item and who asked, and one button to confirm; rejecting asks for a reason. No sign-in is needed, so it works from a phone. The decision goes through the same approvals service as the app: the chain moves on, the history names the approver, and the same emails go out.

- **Opening a link never decides anything.** Mail scanners and previews open links; only the button on the page decides.
- **One person, one step, one decision, once.** A link carries the approval, the approver, the decision and an expiry, signed (HMAC-SHA256) with a key made from `SECRETS_KEY`. It works for 7 days, until the step is decided (by email or in the app), and only while that person is still the approver and their account is active. After that the page says why, and offers signing in.
- **The page keeps the rest back.** The description and the form's answers are only for whoever signs in: the page says there's more, with a link to it.
- **Whoever holds a link can decide in the approver's name**, so the email says not to forward it. Someone who forwards approval emails as a habit should decide in the app instead.
- Links are limited to `LINK_LIMIT` uses a minute per address (30 by default). Every opening, decision and refusal is in the server's log, without the link itself (at `log` level, so *System logs* shows it when `SYSTEM_LOG_LEVEL` is `log` or lower).
- Without `SECRETS_KEY` the emails have no buttons, only the link to the request, as before. Changing `SECRETS_KEY` ends every link already sent.
- Change approvals have no buttons: the board decides in the app, where the plan and the conflicts are.

`GET /api/approval-links/:token` shows the request; `POST /api/approval-links/:token` with an optional `{ "comment": "…" }` decides. No migration.

## Tickets by email

An email to the workspace's support address becomes an incident, and a reply to a ticket email becomes a comment. Admins set the mailbox up on the *Workspace* page (*Tickets by email*): support address, IMAP server, encryption, port, user name, password, folder, what to do with email from someone without an account, and how to tell who an email is from. Saving tries the connection at once. *Modules > Support mailbox* (`/support-mailbox`) shows whether it's connected, when it was last checked, why it fails, and the last 50 emails with what each became; *Check now* reads it without waiting.

**What an email becomes**

- **A new incident** raised by the sender: the subject (without *Re:* or *Fwd:*) is the title, the text is the description, and attachments go on its first comment. Routing, access rules, field rules, SLAs and the usual emails apply as in the app. If a field rule makes a field compulsory that an email can't fill, the email is marked *Failed* with the reason.
- **A public comment**, when it answers one of a ticket's emails (`In-Reply-To` or `References` against the Message-IDs FlowDesk sent or received) or has the number in its subject as `[INC0001234]`. The sender must be allowed to reply on that ticket. Otherwise nothing on it is shown or changed: someone who can't see it gets a ticket of their own, someone who may only read it is ignored. A reply to a merged ticket goes to the one that carries on; a reply to a closed one becomes a new ticket.
- **Nothing**, for automatic replies, bounces, newsletters and lists (`Auto-Submitted`, `Precedence`, `List-Id`, an empty `Return-Path`, delivery reports), email from FlowDesk itself, accounts that are switched off or belong to another workspace, and unknown senders unless the workspace gives them an account. Those accounts are requesters without a password: an admin resets it when they want to sign in.

Quoted text and signatures are removed from replies; a new ticket keeps quoted text, since a forwarded message is often the point. This goes by the marks common mail programs leave (Gmail, Outlook, Apple Mail and phones, in English and a few other languages), so an unusual one can leave some quoted text behind. Attachments follow the rules for uploads (type checked from the bytes, 10 MB each, five per message); refused ones are named in the ticket and in the list. Small pictures from signatures are dropped.

**Who it's from.** Anyone can write any address in *From*, so FlowDesk acts on an email only when your mail server confirms it: a DMARC pass, or an SPF or DKIM pass for the same domain, in the `Authentication-Results` header. Name that server in the settings; for Gmail and Google Workspace it's `mx.google.com`. Only its topmost header counts, since a sender can add headers of their own. Everything else is **held**: nothing happens until an admin chooses *Let it in* or *Discard* on the *Support mailbox* page. **Until the server is named, every email is held**, and the note says which server checked it. *Trust the From address* turns the check off, for a mail server only your own network can send to. When unknown senders get accounts, more than 20 new ones in an hour are held too.

**No loops.** FlowDesk's emails say `Auto-Submitted: auto-generated`, so other systems don't answer them and its own mailbox ignores them. One address can raise at most 20 tickets an hour by email.

**Outgoing email.** While the mailbox is on, ticket emails have the support address as `Reply-To`. Each email keeps one Message-ID, however often sending it is retried.

**The mailbox.** Only email that arrives after connecting is read; what's already there is left alone. Handled emails are marked read and stay in the mailbox. Each Message-ID is handled once. The password is encrypted with `SECRETS_KEY`, never shown, and asked for again when the server, port, user name or encryption changes. Mailboxes aren't cloned with a workspace. The list is kept for a year.

- Microsoft 365 no longer accepts passwords over IMAP, and FlowDesk doesn't do its OAuth sign-in yet, so a Microsoft 365 mailbox can't be read directly. Gmail needs an app password.
- Anyone can write any sender address. Let the mail server check it (SPF, DKIM, DMARC) and refuse what fails; FlowDesk trusts the `Authentication-Results` it adds.

**On the server** (`apps/api/.env`): `INBOUND_MAIL=off` reads no mailbox at all, `INBOUND_POLL_SECONDS` (60) sets how often, and `MAILBOX_PRIVATE_HOSTS=on` allows mail servers on this machine or a private network. Leave that off where strangers can make workspaces, or they could probe your network. A BullMQ job polls; a lock per mailbox in Redis (`@nestjs/locks`) keeps it to one instance at a time.

**Trying it locally.** Mailpit can't be the receiving side: it has POP3 but no IMAP. `docker compose --profile mailbox up -d` starts GreenMail instead, with SMTP on 3025 and IMAP on 3143. Set `MAILBOX_PRIVATE_HOSTS=on`, connect the mailbox with server `localhost`, no encryption, port 3143, the support address as user name and any password, then send an email to that address through port 3025.

`GET`/`PUT`/`DELETE /api/inbound-mail` and `POST /api/inbound-mail/check`, admins only. Tables `mailboxes`, `inbound_emails` and `email_threads`, migration `0028_inbound_mail`.
