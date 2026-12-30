# CRM for FlowDesk: plan of action

Status: **all five phases built**, 29 December 2026 (how it works: *Customers (CRM)* in `docs/guide.md`).

## Answer

Yes, FlowDesk can have a CRM. Lists, filters, boards, custom fields, access rules, history, search, import and export, email and workspaces already exist, and a CRM can use them. Assets, problems and changes were each added as a module this way.

The order matters. FlowDesk is a service desk, so the plan starts with **customers and their tickets**, and adds **sales** (leads and deals) on top. Each phase is usable on its own, so you can stop after any of them.

## Who it's for

This plan is for a workspace that supports outside customers, such as an IT services company, and wants its support and sales history in one place. Confirmed on 29 December 2026: both support customers and sales prospects, with support first. All five phases apply, in the order below.

## What exists, and what's missing

| Need | Today | Work |
| --- | --- | --- |
| Companies and contacts | None. A ticket's requester must be a user account | New tables |
| Tickets by customer | Tickets by email can create an account for an unknown sender | Link tickets to a contact and company |
| Pipeline board | The task board shows tickets and other desk work | Reuse its design; stages differ |
| Follow-ups | Subtasks belong to a ticket | New activities table |
| Files | Attachments belong to a ticket | Allow them on CRM records |
| Billable time | Time entries already have a billable mark | Report it by company |
| Sales people | Roles are requester, agent, approver, manager, admin, list editor | New `sales` role |
| "My records only" | Only incidents and requests can be limited to their owner | Extend access rules to deals |

### Three limits that shape the design

1. **Customers must not simply be given requester accounts.** By default, every requester can read all published knowledge articles, the catalog and the status page, and none of these can be marked internal. A customer's login would show them your internal ones. Customer sign-in therefore waits for phase 5, which adds visibility settings first.
2. **An email address can have one account across all workspaces.** A contact is therefore its own record with an optional link to an account. The same person can be a contact in several workspaces.
3. **Menus and dashboards treat everyone who isn't an agent, manager or admin as a requester.** The `sales` role needs its own menu and home page, without gaining access to tickets.

## Approaches

| Approach | For | Against |
| --- | --- | --- |
| **A. Customers first, then sales (recommended)** | Useful from phase 2; reuses the most; one customer history | The deal pipeline arrives in phase 3 |
| B. Sales pipeline first | Sales sees value sooner | Repeats what cheap CRMs do well; tickets stay unconnected |
| C. Connect an existing CRM (HubSpot, Zoho and so on) | Mature sales features at once | Another subscription, syncing to maintain, customer data in two places |

Choose C if you already pay for a CRM, or need marketing campaigns, call recording or quotes soon.

## Records

| Record | Number | Main fields |
| --- | --- | --- |
| Company | `ACC0001001` | Name, website, email domains, industry, status (prospect, customer, former), owner, parent company, address |
| Contact | None | Name, email, phone, job title, company, optional user account, contact preferences |
| Deal | `OPP0001001` | Title, company, main contact, stage, value, currency, expected close date, owner, lost reason |
| Activity | None | Call, meeting, email, note or task; due date, owner, done; linked to a company, contact or deal |
| Pipeline stage | None | Name, order, chance of winning, open, won or lost |

- **No separate leads table.** A lead is a deal in the first stage with a prospect company, so nothing has to be converted.
- **One currency per workspace** to start with.
- **Amounts are stored as exact decimals.** Forecasts are value times the stage's chance of winning.
- **Tickets gain** an optional company and contact. Internal tickets leave both empty and work as they do now.
- **"Company"** is the name on screen. "Account" would be confused with user accounts.

## Phases

| Phase | What gets built | Done when |
| --- | --- | --- |
| **1. Companies and contacts** | Both records with lists, pages, filters, custom fields, history, search, import, export and cloning; access rules; a switch to turn CRM on per workspace | You can import a customer list, find a customer and see its contacts |
| **2. Customer tickets** | Company and contact on tickets; matching by contact email, then by company email domain; tickets, assets and billable time on the company page; SLA definitions per company | An email from a known customer opens a ticket under the right company with its SLA |
| **3. Sales** | `sales` role, deals, stages, pipeline board, "my deals only" rules | A sales person takes a deal from new to won and can't open tickets |
| **4. Follow-ups and reports** | Activities, reminders by email, pipeline value, forecast, win rate and overdue follow-ups on dashboards | A manager sees this quarter's forecast and which deals have gone quiet |
| **5. Customer portal** | Visibility on articles, catalog items, services and notices; customer sign-in; optionally, seeing the whole company's tickets | A customer sees their own company's tickets and nothing internal |

Phases 1 and 2 are the smallest version worth releasing. Phase 5 carries the most risk, because a mistake there shows internal information to outsiders.

### Effort

With me building, expect roughly an hour of working time per phase, and more for phases 2 and 5. This is an estimate, not a measurement. Your review and trying each phase with real data will take longer than the building.

## Backlog

**Phase 1**
- [x] CRM-1: Tables, numbering and access rules for companies and contacts
- [x] CRM-2: API with list, create, edit and history
- [x] CRM-3: List, detail and form pages, and a *Customers* menu group
- [x] CRM-4: Custom fields, condition filters and global search
- [x] CRM-5: Import, export and cloning; duplicate warnings by email and domain
- [x] CRM-6: Workspace switch, off by default

**Phase 2**
- [x] CRM-7: Company and contact on tickets, forms, lists and filters
- [x] CRM-8: Match incoming email to a contact and company
- [x] CRM-9: Company page showing tickets, assets and billable time
- [x] CRM-10: SLA definitions that apply to chosen companies

**Phase 3**
- [x] CRM-11: `sales` role with its own menu and home page
- [x] CRM-12: Deals, and stage setup for admins
- [x] CRM-13: Pipeline board
- [x] CRM-14: Owner-based access rules

**Phase 4**
- [x] CRM-15: Activities and a timeline on each record
- [x] CRM-16: Reminder emails
- [x] CRM-17: Pipeline, forecast and win-rate widgets

**Phase 5**
- [x] CRM-18: Internal or customer visibility, with everything existing set to internal
- [x] CRM-19: Customer sign-in and company-wide ticket view
- [x] CRM-20: Security review and tests written as an outsider trying to get in

## Risks

| Risk | What we do |
| --- | --- |
| Customers see internal information | No customer sign-in before phase 5; existing content starts as internal |
| One workspace sees another's customers | Every table carries its workspace; tests for each endpoint, as for existing modules |
| Shared domains such as gmail.com match the wrong company | Never match on public email domains; only link automatically when exactly one company fits |
| More personal data is held | Record contact preferences; let admins export and erase a contact. FlowDesk deletes nothing today, so erasing is a new kind of action |
| The new role breaks the database update | Settled in phase 3. Postgres can't use a new role value in the transaction that adds it, and default access rules need it, so migration `0031_sales` rebuilds the type instead. Tested on a copy of the pilot database: everyone kept their roles |
| The product loses focus | The CRM is off unless a workspace turns it on |

Each phase needs a database backup first, the full test run, and a pilot refresh only when you ask.

## Not included

Marketing campaigns, telephone integration, reading personal inboxes, AI lead scoring, and several currencies. They can be planned later if people ask for them. Quotes and invoices were on this list, and were added in December 2026: see the guide.

## Decisions needed

1. **Who are the customers?** Decided: both, with support first.
2. **Are you using a CRM now?** If so, which one, and does its data need to move across?
3. **Can all sales people see every deal, or only their own?** Built as the plan assumed: they see their own, managers and admins see all. An admin can change it in the access rules.
4. **Which currency?** Built with INR as the default. An admin can change it under *Platform, Workspace*.

Nothing here blocks phase 1. Question 2 is best answered before importing real customers, and 3 and 4 before phase 3.
