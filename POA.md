# Custom ITSM tool: plan of action

Dec 16, 2026 · @Divyanshu Mishra

Build a small first version covering incidents and service requests, then add the rest once people use it. This plan assumes one full-time developer using React, NestJS and PostgreSQL and about 10 weeks to pilot; both are planning assumptions to adjust.

## Scope and stack

| Area | Choice |
| --- | --- |
| In version 1 | Incidents, service requests, approvals, SLAs, notifications, knowledge base, basic dashboard |
| Later | Problem, change, asset and CMDB, workflow builder, AI features |
| Frontend | React |
| Backend | NestJS (Node.js, TypeScript) |
| Database | PostgreSQL |
| Background jobs | BullMQ with Redis, for SLA timers, escalations and email |
| Sign-in | Company single sign-on if available, otherwise email and password using a maintained auth library |

## Phases

| Phase | Weeks | Work | Done when |
| --- | --- | --- | --- |
| 1. Requirements | 1 | List users, ticket types, categories, priorities, SLA targets and approvers | Stakeholders sign off the list |
| 2. Design | 2 | Data model, roles, status workflows, screen wireframes | Every status change has an owner and a rule |
| 3. Core tickets | 3–5 | Sign-in, roles, ticket create, assign, update, comments, attachments, audit trail | An incident goes from New to Closed |
| 4. Process | 6–7 | Service catalog, approvals, SLA timers, escalations, notifications | A request is approved, fulfilled and timed correctly |
| 5. Self-service and reports | 8 | Portal, knowledge base, dashboard | A requester raises and tracks a ticket unaided |
| 6. Test and pilot | 9–10 | Role and SLA testing, fixes, pilot with one team | Pilot team runs real tickets for a week |

## Ticket workflows

*Diagram: Incidents and requests follow separate paths to Closed (ticket status flows · incident and service request)*

| Status change | Who | Rule |
| --- | --- | --- |
| New to Assigned | System or service desk | Route to a group by category |
| Assigned to In progress | Agent | Record the first response time |
| In progress to On hold | Agent | Reason required; resolution SLA pauses |
| In progress to Resolved | Agent | Resolution note required |
| Resolved to Closed | Requester or system | Auto-close after 3 days without reply |
| Resolved to In progress | Requester | Comment required |
| Approval to In fulfilment | Approver | Catalog item decides who approves |
| Approval to Rejected | Approver | Reason required |

| Priority | Meaning | First response | Resolution |
| --- | --- | --- | --- |
| P1 | Service down for many users | 15 minutes | 4 hours |
| P2 | Major function impaired | 30 minutes | 8 hours |
| P3 | One user or a small group blocked | 4 hours | 3 business days |
| P4 | Minor issue or question | 1 business day | 5 business days |

The SLA times are starting values; agree real targets in phase 1.

## Build backlog

Work these in order; each one can be tested on its own.

- [ ] ITSM-1: Confirm ticket types, categories, priorities and SLA targets
- [ ] ITSM-2: Design the data model (users, groups, tickets, comments, SLAs, approvals, audit log)
- [ ] ITSM-3: Set up the repository, database and deployment pipeline
- [ ] ITSM-4: Build sign-in and role-based access
- [ ] ITSM-5: Create, list and view tickets
- [ ] ITSM-6: Enforce the status changes and record the audit trail
- [ ] ITSM-7: Add assignment groups and auto-routing
- [ ] ITSM-8: Add comments, work notes and attachments
- [ ] ITSM-9: Build the service catalog and approvals
- [ ] ITSM-10: Add SLA timers, pause and escalation
- [ ] ITSM-11: Send email notifications
- [ ] ITSM-12: Build the requester portal and knowledge base
- [ ] ITSM-13: Build the dashboard
- [ ] ITSM-14: Test permissions, workflows and SLAs, then run the pilot
