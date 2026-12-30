# FlowDesk

An IT service desk you run on your own server: incidents, service requests, approvals, SLAs, a self-service portal and a knowledge base. Free to run, for a company or for one person looking after IT for others.

![The FlowDesk dashboard: open tickets along the flow, by priority and by group, and the latest tickets](apps/web/public/screens/desk-dashboard.webp)

## What it does

- **Incidents and service requests.** Two kinds of tickets, P1 to P4. Each moves from New through Assigned and In progress to Resolved and Closed, and every change is in its history.
- **Routing.** A ticket's category sends it to an assignment group's queue; catalog items go to their fulfilment group.
- **Service catalog and approvals.** Requests are ordered from a catalog with their own forms. Items can need an ordered chain of approvers.
- **SLAs.** Response and resolution clocks per priority, counted on business hours and holidays, paused while on hold. Warnings and breaches go to the group's manager.
- **Subtasks.** Hand part of a ticket to another group. The ticket can't be resolved until its subtasks are done.
- **Portal and knowledge base.** Requesters report problems, ask for things and follow their tickets. Help articles are suggested as they type.
- **Problems and changes.** Track the cause behind repeat incidents, and plan, approve and schedule changes on a calendar.
- **Assets.** What you own, who has it, and how things depend on each other.
- **Task board.** Tickets and subtasks as cards by state, dragged from one to the next.
- **Time tracking.** Time logged on tickets and subtasks, billable or not, with a report by group, agent, category or ticket.
- **Service status.** A page that says how each service is doing, with notices for outages and planned work.
- **Email notifications.** Requesters, assignees, queues and approvers hear about what changed, and approvers can answer from the email.
- **Tickets by email.** A message to the support address becomes an incident, and replies become comments.
- **Dashboard and reports.** Open work along the flow, SLA compliance, and what is at risk right now.
- **Access control.** Rules per table, field and role, down to "only tickets in my groups".
- **Tables and fields.** Admins add columns to any table and make fields mandatory or hidden, per state if needed.
- **Customers (optional CRM).** Companies and contacts on tickets, assets, time and SLAs; deals on a pipeline board, follow-up reminders and sales figures; and a portal where customers follow their own tickets.
- **Workspaces.** Organisations sign up from the homepage and each gets its own workspace. Nothing in one is visible from another.
- **Your brand.** Put your logo and name in the header: "FlowDesk × Acme", or Acme alone.
- **Portal of its own.** Requesters stay in the self-service portal and never see the agents' desk.
- **AgentDesk and the Agent Panel.** AgentDesk is a helper in the portal that guides people to the right form, their tickets and help articles, and answers with AI once you give it an agent. Staff get an Agent Panel they can pin to the right of any desk page.
- **Topics.** Admins draw guided conversations on a drag-and-drop canvas: ask questions, branch on the answers, and raise or update incidents, requests and help articles as the person chatting, in AgentDesk, the Agent Panel or both.
- **Plans and rate limits.** Each workspace has a usage plan that sets its limits on requests, AI messages, topic steps and new records, counted in Redis; sign-in is limited per person and per address.
- **Export and import.** Every list downloads as CSV, XML or JSON; incidents, requests, groups, categories and articles import from CSV or XML, with a preview of each row first.
- **Config sets.** Setup changes are recorded as admins make them, exported as a signed file, and previewed, committed and backed out on another FlowDesk.
- **Cloning.** A whole workspace copies into a new one, here or on another server: masked for testing, or moved with everyone's passwords in an encrypted file.
- **Connections.** Pull config sets or a whole workspace straight from another FlowDesk with a short-lived key, instead of carrying files.
- **AI agents and MCP.** Add Claude, ChatGPT or Gemini with your own API key as a chat assistant that can look things up and act on tickets. Or connect any AI assistant to FlowDesk's MCP server with a personal access token. Either way the AI acts as the person using it, with their access.

![An incident in progress: its path from New to Closed, the conversation, and the assignment panel](apps/web/public/screens/ticket-detail.webp)

## Run it

You need Docker with Compose. The stack brings PostgreSQL 17, Redis 7 and Mailpit (a test inbox), and serves the app on port 80.

```powershell
Copy-Item .env.pilot.example .env.pilot
```

Set the database password, the first admin's email and password, and `APP_URL` in `.env.pilot`, then:

```powershell
docker compose -f compose.pilot.yml --env-file .env.pilot up -d --build
```

The first start creates the database and the first workspace with its admin. Open the address you set in `APP_URL` and sign in. [docs/pilot.md](docs/pilot.md) covers backups, updates, email and running it on an office network.

Nobody else can create workspaces on your server unless you set `SIGNUP=open` in `.env.pilot`. To store AI provider keys, set `SECRETS_KEY` there too (the example file says how to make one).

## Develop

Requirements: Node.js 22.12 or later, pnpm 10, Docker.

```powershell
pnpm install
pnpm infra:up
Copy-Item apps/api/.env.example apps/api/.env
pnpm --filter api db:migrate
pnpm --filter api db:seed
```

Then run the API and the web app, each in its own terminal:

```powershell
pnpm dev:api
```

```powershell
pnpm dev:web
```

Open http://localhost:5173 and sign in with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from `apps/api/.env`. To fill it with sample people and tickets, set `SAMPLE_PASSWORD` there and run `pnpm --filter api db:samples`. Then `pnpm --filter api db:samples:crm` turns the CRM on and adds sample customers, deals and follow-ups, and `pnpm --filter api db:samples:hr` turns employee records on and adds made-up employees. `pnpm --filter api db:samples:more`, last, fills the pages those leave empty.

| Command | What it does |
| --- | --- |
| `pnpm --filter api test` | Unit tests |
| `pnpm --filter api test:e2e` | End-to-end API tests, on their own `itsm_test` database |
| `pnpm lint` / `pnpm build` | Lint and build both apps |
| `pnpm --filter api db:generate --name=<change>` | A migration after editing `apps/api/src/database/schema.ts` |

## How it's built

| Part | Stack |
| --- | --- |
| `apps/api` | NestJS 12 (ESM), Drizzle ORM on PostgreSQL, BullMQ on Redis, session cookies, Zod validation, Vitest |
| `apps/web` | React 19 and Vite |
| `docker/`, `compose.pilot.yml` | nginx for the web app, the API, PostgreSQL, Redis and Mailpit |

## Documentation

- [docs/guide.md](docs/guide.md): how each feature works, with its endpoints and migrations
- [docs/pilot.md](docs/pilot.md): running FlowDesk for a team, day to day
- [docs/requirements.md](docs/requirements.md): the requirements it was built to
- [POA.md](POA.md): the plan of action

Before you open FlowDesk to anyone else, fill in the marked placeholders in the terms and privacy pages (`apps/web/src/site/`) and have a lawyer review them.
