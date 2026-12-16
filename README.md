# ITSM

Custom IT service management tool: incidents, service requests, approvals, SLAs. See [POA.md](POA.md) for the plan and [docs/requirements.md](docs/requirements.md) for the requirements draft.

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
- Admins create users (`POST /api/users`). Self sign-up for requesters is off unless `ALLOW_SIGNUP=true`.
- **Adding SSO later:** `@nestjs/authentication` has a built-in OpenID Connect flow (Entra ID, Google, Okta). It creates the same session through `SignInService`, so `SessionAuth` and every policy stay unchanged. External accounts link to users through the `user_identities` table; `users.password_hash` is nullable for SSO-only accounts.

## Tickets (ITSM-5)

- `POST /api/tickets`: incidents, or service requests from a catalog item (its required fields are enforced). Numbers are `INC0001001` / `REQ0001002`. Staff may raise a ticket for another user (`requesterId`).
- `GET /api/tickets`: filters `status` (comma-separated), `type`, `priority`, `requester`/`assignee` (`me` or an id), `q` (number or title), `page`, `pageSize` (max 100); newest first.
- `GET /api/tickets/:idOrNumber`: requesters see tickets raised by or for them; agents, managers and admins see all. A ticket you can't see is a 404, so numbers can't be probed.
- `GET /api/categories`, `GET /api/catalog-items`: lookups for the forms.

## Backlog status

- [x] ITSM-1 Requirements draft (POA defaults, awaiting stakeholder sign-off)
- [x] ITSM-2 Data model (`apps/api/src/database/schema.ts`) and seed
- [x] ITSM-3 Repository, database, CI (deployment target still to be chosen)
- [x] ITSM-4 Sign-in and role-based access
- [x] ITSM-5 Create, list and view tickets (API + web)
- [ ] ITSM-6 onwards
