# Moving work between FlowDesk instances

Status: **proposal, second draft.** Built so far: data export (CSV, XML, JSON) from every list, up to 10,000 rows, without the background job for bigger exports; data import (CSV, XML) into incidents, requests, groups, categories and articles, up to 2,000 rows, with preview and history but no undo yet; config sets for groups, categories, the catalog, SLA definitions, fields, access rules, list layouts and topics, as signed JSON files, with preview, conflicts, commit and back-out (see the guide for what differs from this design); cloning into a new workspace by file, as a masked test copy or an encrypted move, and refreshing an existing workspace with a backup, preservers and undo; pulling config sets and clones directly from another instance, with short-lived keys made for one purpose (the guide's *Pulling from another FlowDesk*); not yet jobs or the CLI.

FlowDesk gets three tools, under a new **Instance tools** section in Administration:

| Tool | Copies | Typical use |
|---|---|---|
| **Cloning** | Everything: setup *and* data (people, tickets, comments, attachments, history) | Refresh a test instance from production; move a workspace to a new server |
| **Config sets** (FlowDesk's name for update sets) | Only configuration and application changes, recorded as you make them | Build a catalog item, SLA and topic on test, then move exactly those changes to production |
| **Data export and import** | Rows of one table at a time, as CSV or XML | Hand tickets to a spreadsheet, load users or articles from another system, move a list of records between instances |

**Why "config sets":** "Change set" would collide with *Change* (change requests) once FlowDesk has change management, and "update set" is another product's term. A config set says what it holds.

## What the data looks like today

I surveyed `src/database/schema.ts` (about 30 tables). The points that shape all three tools:

1. **IDs are random UUIDs, different on every instance.** The same "Network Team" has a different ID on test and production, so nothing can rely on copying IDs.
2. **Most setup has a readable key per workspace:** groups, categories, calendars and catalog items by name, articles by slug, fields by table and key, SLA policies by priority and ticket type. Access rules, topics and AI agents have none.
3. **Some references hide inside JSON:** a topic's "create request" block names a catalog item, and `organisations.virtual_agent` names an agent. Catalog forms and field state rules may too. Each needs its own rewriter.
4. **Secrets:** AI agent keys are encrypted with each instance's own `SECRETS_KEY`. Password hashes, MFA, sign-in identities and API tokens are credentials.
5. **Records carry numbers and counters:** ticket and subtask numbers, and the workspace's `ticket_counter` and `subtask_counter`.
6. **Writes have side effects:** a new ticket normally sends emails (through the outbox) and starts SLA timers.
7. **What exists already:** a user CSV import with a dry run (`users/user-import.ts`, up to 500 rows), which tool 3 grows out of. There is no export yet.

## Shared building blocks

| Block | Purpose |
|---|---|
| **Instance identity** | Each instance makes an `instance_id` once at first start and keeps it in a one-row `instance` table |
| **`transfer_links`** | `(org_id, table, source_instance, source_id) → target_id, last_applied_hash`. It records which target row each imported item became, so later imports update the same row even after a rename, and so conflicts can be spotted |
| **Table adapters** | One small file per table: its readable key, its references (including inside JSON), which fields are secret, and a Zod schema. All three tools use them |
| **Transfer key** | `TRANSFER_KEY`, set by the operator on both instances. It signs files (HMAC-SHA256) so an edited file is refused, and encrypts the ones that hold personal data or secrets |
| **Quiet writes** | Imports write without sending emails, events or SLA notices. One audit entry per import, not one per row |
| **Jobs** | Large exports and imports run on the existing BullMQ queue, and the page shows their progress |

**Matching an incoming item to a target row,** in this order:
1. a `transfer_links` entry;
2. else the readable key;
3. else it's new.

## 1. Cloning: everything, data and all

### What it does

Copies a whole workspace from a **source** instance to a **target**:
- every setup table;
- people, tickets, subtasks, comments, attachments, approvals, SLA timers, history, saved list layouts and sent-email records.

The target ends up looking like the source did at the moment the clone started.

**The target is one of two:**
- **A new workspace on the target instance.** This is the safe default; nothing existing is touched.
- **An existing workspace, overwritten.** Used to refresh test from production.
  - The target first takes a backup of that workspace (a clone package of it, kept for 7 days).
  - Only an admin of the target workspace can start it, and they type the workspace's name to confirm.

**Preserved on overwrite** (ServiceNow calls these "preservers"; the screen lists them, all ticked by default):
- the target's own admin accounts and their passwords, so you can still sign in after the refresh;
- the target's AI agent keys and API tokens;
- the target's branding (so test still *looks* like test), its plan and its rate limits.

### How people and secrets move

| Item | Moving to a new server | Refreshing a test copy |
|---|---|---|
| People | Copied | Copied |
| Password hashes, MFA | **Copied:** the same people keep signing in | **Not copied:** people arrive deactivated with no password, except preserved admins |
| Sign-in identities (SSO links) | Copied | Not copied |
| AI agent keys | Decrypted on the source, carried inside the encrypted package, re-encrypted with the target's key | Not copied; agents arrive disabled |
| API tokens, sessions | Never copied (sign in again, make new tokens) | Never copied |
| Masking | Off | **On by default:** names become *Person 17*, emails *person17@example.invalid*; ticket text masked only if ticked |

The two modes are picked at the start: **"Move this workspace"** or **"Copy to test"**. Copying credentials needs `TRANSFER_KEY` set on both sides, because the package then holds them.

### How it runs

1. **Export (source):** a job streams each table into a zip.
   - `manifest.json`: format version, source instance, schema version (migration count), row counts, mode;
   - one JSON-lines file per table;
   - `attachments/<sha256>` for the files.
   The zip is encrypted and signed with the transfer key.
2. **Carry:** download the zip on the source and upload it on the target. A **direct pull** comes later (step 5 of the order of work): the target holds the source's URL and a short-lived `clone:read` token made by a source admin.
3. **Check (target):**
   - the signature;
   - the schema version: refuse a package from a newer FlowDesk, and upgrade older formats through converters;
   - the space needed;
   - the row counts.
4. **Load (target), as a job in one transaction:**
   - give every row a new UUID and rewrite every reference (columns and JSON);
   - keep ticket numbers, and set the counters to the highest number plus one;
   - copy SLA timers as they are (paused and breached included), and copy `sent_emails` so no reminder goes out again;
   - put attachments into the target storage, storing each file once by its hash;
   - nothing is emailed;
   - fill `transfer_links` for every setup row, so config sets moved later find their targets.
5. **Finish:** an audit entry and a report (rows per table, what was preserved, what was masked). For an overwrite, an **Undo clone** button restores the backup for 7 days.

**Size:** exports stream, and imports load 1,000 rows at a time. For very large workspaces the same code runs from a CLI (`pnpm --filter api clone export|import`), with no HTTP timeouts.

## 2. Config sets: configuration and application changes only

### What counts as configuration

Configuration is:
- groups (name, manager, settings; **not** their members);
- categories and routing;
- business calendars and holidays;
- SLA policies;
- the service catalog and its approvers (by email);
- fields and field rules;
- access rules;
- list layouts;
- topics;
- AI agents, without keys;
- knowledge articles, as an opt-in per set;
- workspace settings (name, virtual agent, branding).

Never configuration: tickets and everything under them, people, sessions, tokens, emails, plans and limits.

### Recording changes as you make them

- **One current set per admin.** An admin makes a set, e.g. "VPN catalog item", and marks it **current**. The header shows "Config set: VPN catalog item" while it's current. With no set current, changes go to the workspace's **Default** set, so nothing is ever lost.
- **What each change records:** while a set is current, every create, update or delete of a configuration row writes an entry to that set:
  - the table and the row;
  - the action;
  - the row's full state after the change (a snapshot, not a diff);
  - who made it, and when.
- **Repeated edits:** editing the same row again replaces its entry, so a set holds each row once, at its latest state.
- **Where recording happens:** in the API, not database triggers. Each configuration service calls `ConfigSets.record(...)` inside the same transaction as its write. A test lists every configuration table and fails if one can be written without being recorded, so a new screen can't quietly skip recording.
- **Moving entries:** an entry can be moved to another set or removed from a set (e.g. an experiment you don't want to ship).
- **States:**
  - **In progress:** recording.
  - **Complete:** frozen, ready to export. Reopening creates a copy, so what was exported stays as it was.
  - **Ignore:** kept, never exported.

### Moving a set

1. **Export** the complete set as an **XML file** (readable and easy to compare in a diff; also offered as JSON).
   - It holds each entry's snapshot, and references written as `{table, source id, readable key}`.
   - Its own dependencies come along if they aren't in the set, e.g. a new category the catalog item needs, made before the set started. The screen lists them as "included because…".
   - Signed with the transfer key.
2. **Import** on the target. The file is retrieved, not applied: it appears in **Retrieved config sets**.
3. **Preview.** Each entry gets a result:

   | Result | Meaning | Default action |
   |---|---|---|
   | Create | Not on the target | Apply |
   | Update | On the target and untouched there since it was last moved | Apply |
   | Unchanged | Same as the target | Skip |
   | **Conflict** | Changed on the target too since it was last moved (or never moved, and different) | **Admin picks:** take the set's version, keep the target's, or skip |
   | Missing reference | Points at something neither the set nor the target has | Admin maps it to a target item, or clears it where allowed |
   | Delete | Deleted on the source | Deactivates on the target (`active = false`) where the table has it; hard deletes only for rows with no history, e.g. a holiday |
   | Blocked | Fails validation or comes from a newer FlowDesk | Can't commit |

   Nothing commits while a Conflict, Missing reference or Blocked row is unsettled.
4. **Commit.**
   - Everything goes in one transaction, in dependency order, through quiet writes.
   - The commit itself is recorded in the target's current set, so a set can move test → staging → production unchanged.
   - Afterwards the caches for access rules, fields and plan limits are cleared.
5. **Back out.**
   - A committed set can be backed out: the target restores each row's state from before the commit (kept with the commit).
   - Back-out is refused for rows edited after the commit; the screen lists them.

**Merging:** several complete sets can be merged into one (the later entry wins per row) to move a batch of work as one file.

**After a clone, sets match automatically:** cloning fills `transfer_links`, so a set made on test after a clone from production finds its production rows straight away.

## 3. Data export and import: CSV and XML

### Export

- **Where:** any list (incidents, requests, subtasks, users, groups, articles, catalog, SLA timers) gets **Export**, plus a page under Instance tools for any table.
- **Rows:** whatever the list's current filter and sort show, or a whole table.
- **Columns:**
  - The list's columns, or all fields, including custom fields.
  - References are written readably: the group by name, people by email, the category by name, the parent ticket by number. A `sys_id` column holds the row's UUID for round trips.
- **Formats:**
  - **CSV:** UTF-8 with a byte-order mark, so Excel opens it correctly. Cells starting with `=`, `+`, `-`, `@` or tab get a leading `'`, so a spreadsheet won't run them as formulas.
  - **XML:** `<flowdesk table="tickets" exported="..." instance="..."><row>…</row></flowdesk>`, one element per field, with attachments listed by name and hash (not embedded).
  - **JSON:** offered too, since the clone and config set code already writes it.
- **Who can export what:** each person exports only what the access rules let them read, field by field. Hidden and restricted fields stay out. Only admins export people and access rules.
- **Size:** up to 10,000 rows are downloaded straight away; above that, a job makes the file and the page offers it when ready.

### Import

1. **Upload** a CSV or XML file and pick the table. An XML file made by FlowDesk names its table itself.
2. **Map columns.** FlowDesk suggests a field for each column by name; you change or ignore any. Mappings can be saved per table, e.g. "Freshdesk tickets".
3. **Match:** choose how a row finds an existing record:
   - `sys_id`, for FlowDesk round trips;
   - the readable key: ticket number, user email, article slug, group name;
   - or never, so every row is new.
4. **Preview** (the dry run the user import already has): each row shows **create**, **update**, **unchanged** or **error**, with the reason. Examples: "Group 'Netwrk' not found", "Priority must be P1–P4", "Not allowed to set *assignee*".
5. **Import** the valid rows. One import is one transaction, or optionally skip-and-report for the errors.
   - It uses quiet writes, so no emails for imported tickets, with an option for new tickets to notify as usual.
   - Ticket numbers: kept when the column is mapped and free; otherwise new numbers, with the old one kept in a field.
   - Imports show in **Import history**, with the file, counts and a downloadable error report. A whole import can be deleted again within 7 days (rows created by it and not edited since).

**What's importable:**
- tickets (incidents and requests), subtasks and comments (matched to a ticket by number);
- users (replacing today's CSV import, which this generalises);
- groups and their members, categories, catalog items, articles, and holidays.

Attachments and history aren't importable from CSV or XML; cloning carries those.

## Security

- **Who:**
  - Cloning and config sets need a new `instance_admin` permission, admins only and grantable separately.
  - Data export follows the access rules; data import needs write access to the table, and admin for users and access rules.
  - Every export and import is in the audit trail.
- **Files:**
  - Signed with the transfer key. An unsigned config set or clone needs an explicit "I trust this file" from an `instance_admin`, and an unsigned clone can never carry credentials.
  - Validated with Zod per row, and capped in size: CSV/XML 20 MB, config sets 25 MB, clones set by the operator.
- **XML parsing:** no DTDs or external entities (XXE), with depth and size limits, using a parser that never fetches anything.
- **CSV export:** formula injection is neutralised (see Export).
- **Personal data:**
  - Clone files and data exports hold personal data, and the screen says so.
  - Clone files are always encrypted when `TRANSFER_KEY` is set.
  - Test copies mask people by default.
  - Exports of people need admin.
- **Tenancy:** every import writes only into the importing person's workspace, or into a new one for clones, through the same org scoping as the rest of the app.
- **Rate limits:** a new `transfer` limit group: a few clones per day, a few dozen imports per hour, set by the plan.

## Changes to the code

| Area | Change |
|---|---|
| Schema | `instance`; `transfer_links`; `config_sets` and `config_set_entries`; `transfers` (import, commit and clone log, including before-states for back-out and undo); `import_mappings`; `updated_at` on calendars and holidays |
| `src/transfer/` (new) | Table adapters, signer and encryption, CSV and XML readers and writers, preview, apply, back-out, quiet writes |
| `src/config-sets/` (new) | Recording service, called by every configuration service; set lifecycle; export and commit |
| `src/clone/` (new) | Streaming export and import jobs, preservers, masking, CLI |
| Existing modules | Configuration services call the recorder; list endpoints accept an export format; user import moves onto the generic importer |
| Web | **Instance tools:** Cloning, Config sets (list, current-set picker in the header, entries, retrieved sets with preview and commit), Data import (upload, map, preview, history). **Export** button on lists |
| Tests | Round trips per table; recording coverage test; conflict, missing-reference and back-out; clone with remapped IDs, no emails, preservers, masking; signature and XML attack files refused; CSV formula escaping; access rules respected on export |

## Suggested order of work

1. **Data export and import, CSV and XML:** the smallest piece, useful on its own, and it builds the table adapters the other two need.
2. **Config sets:** recording, export, preview, commit, back-out.
3. **Cloning into a new workspace,** by file.
4. **Cloning over an existing workspace,** with preservers, masking and undo.
5. **Direct pull between instances,** if moving files around becomes a chore. *Built.*

## Questions for you

1. **Order:** is data export and import first right, or do you want config sets or cloning first?
2. **Articles:** should knowledge articles count as configuration (moved by config sets) or as data (moved by cloning and import)? The draft makes them opt-in per set.
3. **Clone scope:** whole workspace only, or should cloning also offer the whole instance (every workspace on the server) for operators moving servers?
4. **The name:** keep "config sets", or would you prefer another, e.g. "release sets" or keeping "update sets"?
