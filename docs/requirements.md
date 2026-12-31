# FlowDesk v1 — Requirements draft (ITSM-1)

Status: **DRAFT for stakeholder sign-off** · Prepared 2026-12-16 · Source: POA.md defaults

Everything below is seeded as editable data (see `apps/api/src/database/seed.ts`), so changing a value after sign-off does not need a code change.

## Users and roles

| Role | Can do |
| --- | --- |
| Requester | Raise incidents/requests, view own tickets, comment, reopen resolved tickets, confirm closure, read KB |
| Agent | Everything a requester can, plus work tickets in their groups: assign, update status, work notes, resolve |
| Approver | Approve or reject service requests routed to them |
| Manager | Agent rights across all groups, dashboard, reassignment |
| Admin | Users, groups, categories, catalog, SLA policies, business calendar |

A user can hold several roles (e.g. Agent + Approver).

## Ticket types

- **Incident** — something is broken or degraded.
- **Service request** — something is wanted from the service catalog; may need approval.

## Categories and default assignment groups

| Category | Default group |
| --- | --- |
| Hardware | Desktop Support |
| Software | Application Support |
| Network | Network Team |
| Access & Accounts | Service Desk |
| Email & Collaboration | Application Support |
| Other | Service Desk |

## Priorities and SLA targets

| Priority | Meaning | First response | Resolution |
| --- | --- | --- | --- |
| P1 | Service down for many users | 15 minutes | 4 hours |
| P2 | Major function impaired | 30 minutes | 8 hours |
| P3 | One user or a small group blocked | 4 hours | 3 business days |
| P4 | Minor issue or question | 1 business day | 5 business days |

- P1/P2 run on 24×7 clock time. P3/P4 run on the business calendar.
- **Business calendar:** Mon–Fri 09:00–18:00, Asia/Kolkata (IST). 1 business day = 9 business hours. Holidays are entered as data.
- Resolution SLA pauses while the ticket is **On hold**, and while it is **Resolved** awaiting the requester (a reopen resumes it with the time left).
- Escalation: notify the assignment group's manager at 80% of target and on breach.

## Status workflows

Incident: New → Assigned → In progress ⇄ On hold → Resolved → Closed (Resolved → In progress on reopen).
Service request: New → Pending approval → (Rejected | Assigned) → In progress ⇄ On hold → Resolved → Closed.

| Status change | Who | Rule |
| --- | --- | --- |
| New → Assigned | System or service desk | Route to a group by category |
| Assigned → In progress | Agent | Record the first response time |
| In progress → On hold | Agent | Reason required; resolution SLA pauses |
| In progress → Resolved | Agent | Resolution note required |
| Resolved → Closed | Requester or system | Auto-close after 3 days without reply |
| Resolved → In progress | Requester | Comment required |
| Pending approval → Assigned (in fulfilment) | Approver | Catalog item decides who approves |
| Pending approval → Rejected | Approver | Reason required |
| Any status before Resolved → Closed | Requester, by cancelling | Reason optional |

## Sign-in

Email + password for v1 (no SSO exists yet). Users are linked to identities through a provider-agnostic table so an OIDC provider (Entra ID, Google, Okta) can be added later without changing user records.

## Open questions for stakeholders

1. Are the six categories and their groups right? Who are the group members and managers?
2. Are the P1–P4 targets acceptable, and should P2 really run 24×7?
3. Which catalog items are needed at launch, and who approves each?
4. Which public holidays go on the calendar for 2027?
5. Who is the pilot team (phase 6)?

## Sign-off

| Name | Role | Date | Approved |
| --- | --- | --- | --- |
| | | | |
