# HRMS for FlowDesk: plan of action

Status: **all eight phases built**, 29 December 2026. How it works is in [guide.md](../guide.md#employee-records-hr).

## Answer

Yes, FlowDesk can have an HRMS. It would be a module you switch on, like the CRM, used by your own company.

Build three parts now: **employee records**, **leave**, and **joining and leaving**. Add attendance, payroll, performance and hiring later. The first three are useful together from day one, and each later part needs employee records to exist first.

Two conditions come before anything else:

1. **HR data must be closed to IT admins by default.** Today an admin can open nearly everything in FlowDesk.
2. **No real employee data until the server uses HTTPS.** The pilot sends everything across the office network unencrypted (`docs/pilot.md`, *Security*). Building and testing with made-up people can start straight away.

## What was decided

| Question | Answer (29 December 2026) |
| --- | --- |
| Part of FlowDesk, or separate? | A module in FlowDesk |
| Who is it for? | Our own company |
| Which parts? | What's necessary now; the rest planned for later |

One company means one set of rules. Leave types and balances still get a settings page, because policies change, but there's no policy designer.

## What exists, and what's missing

| Need | Today | Work |
| --- | --- | --- |
| Employee records | A user has a name, email, roles and whether they're active | New employees table, linked to a user |
| Reporting lines | Groups have a manager; people don't | A manager on each employee |
| Approvals | Belong to a ticket or a change only, enforced by the database | Leave gets its own decision; reuse the approvals page and the email buttons |
| Holidays | On business calendars, used for SLAs | Reuse them for leave: each employee follows one calendar |
| Documents | Attachments belong to a ticket only | A separate table and storage folder, with access checked on every download |
| Joiner tasks for IT | Requests, subtasks, routing and assets with an owner | Reuse: a checklist raises the IT request |
| "My team only" | Access rules know "mine" and "my groups", not "people who report to me" | New condition |
| Import, export, history, custom fields, search | Exist for every module | Reuse, with sensitive fields left out |

### Four limits that shape the design

1. **Admins see everything today.** They write the access rules and give out roles, so a rule alone can't keep them out. HR access is therefore fixed in code, as customer access is (`src/access/customer-access.ts`). A new `hr` role is given only by someone who already has it, and every grant is recorded. The first one is named when the module is switched on.
2. **Someone with the server or a backup can still read the database.** Bank, PAN and similar numbers are therefore encrypted with a key kept outside it, as mailbox passwords are now. This limits the damage; whoever runs the server still has to be trusted.
3. **Copies spread data.** Cloning, pulling from another FlowDesk, exports, global search, history and the AI tools all reach across modules. HR tables stay out of all of them unless listed on purpose, and a test fails if a new one is added without deciding.
4. **People and tickets are never deleted.** Accounts are switched off, and only a CRM contact can be erased. HR records need a retention period and real deletion when it ends.

## Approaches

| Approach | For | Against |
| --- | --- | --- |
| **A. Records, leave and joining first (recommended)** | Useful early; reuses the most; the risky parts wait | No payroll at first |
| B. Payroll first | Removes the biggest monthly chore | Needs records, leave and attendance anyway; errors cost money and penalties |
| C. Buy an HRMS and connect it | Mature payroll, kept up to date with the law | A subscription; HR data held by another company; syncing to maintain |

Choose C if payroll is the main reason you want an HRMS. A and C also combine: FlowDesk keeps records and leave, and a payroll provider pays people.

## Records

| Record | Number | Main fields |
| --- | --- | --- |
| Employee | `EMP0001001` | User account, manager, department, job title, location, type, joining date, probation end, status, last working day |
| Private details | None | Date of birth, home address, emergency contact, bank account, PAN, UAN. HR and the employee only |
| Leave type | None | Name, paid or not, yearly days, how it builds up, carry-forward limit, half days, document needed |
| Leave entry | None | Employee, type, days added or used, date, reason. A balance is the sum of its entries |
| Leave request | `LVE0001001` | Employee, type, dates, half day, reason, status, who decided |
| Checklist | None | Joining or leaving, employee, tasks with an owner and due date |
| HR document | None | Employee, kind, file, who may see it, expiry date |

- **An employee isn't the same as a user.** Someone can be an employee before their account exists, and stays on record after it's switched off.
- **Balances are never typed over.** HR adds a correcting entry with a reason, so every balance can be explained.
- **Departments are not groups.** Groups route tickets; one person can be in several.
- **No Aadhaar numbers** unless a law or filing you make requires them.

### Who sees what

| | Employee | Manager | HR | IT admin |
| --- | --- | --- | --- | --- |
| Directory: name, job, department, manager, work contact | Yes | Yes | Yes | Yes |
| Employment details | Own | Their team | Yes | No |
| Private details and documents | Own | No | Yes | No |
| Leave dates | Own | Their team | Yes | No |
| Leave type, reason and medical note | Own | Type only | Yes | No |
| Pay | Own | No | Yes | No |

"Their team" means people below them in the reporting line, not only direct reports.

## Phases

### Build now

| Phase | What gets built | Done when |
| --- | --- | --- |
| **1. People** | Employees, private details, reporting lines, directory and organisation chart, `hr` role, access fixed in code, a log of who opened private details, import, workspace switch | HR imports everyone, an employee sees their own record, and an IT admin can't open anyone's private details |
| **2. Leave** | Leave types, balances, requests, manager's decision in the app or by email, team calendar, holidays, reminders, year-end carry-forward | Someone asks for three days across a holiday, their manager approves by email, and the balance drops by the right number |
| **3. Joining and leaving** | Checklists for HR, IT and the manager; an IT request for the account and laptop; documents; on leaving, assets to return and access to remove | A new joiner's laptop and account are ready on day one, and a leaver's account is off on their last day |

Phases 1 and 2 are the smallest version worth releasing.

### Add later

| Phase | What gets built | Start it when |
| --- | --- | --- |
| **4. Attendance** | Check-in and out, corrections with approval, late and short days, monthly summary | Leave has run for a full month |
| **5. Payroll export** | Monthly file of joiners, leavers, unpaid leave and changes for your accountant or payroll provider; payslips uploaded for each employee | Phase 2, and phase 4 if pay depends on attendance |
| **6. Payroll calculation** | Salary structures, PF, ESI, professional tax, TDS, payslips, and the figures for each return | Only if phase 5 isn't enough. See *Payroll* |
| **7. Performance** | Goals, review cycles, self and manager reviews | Reporting lines have been correct for a cycle |
| **8. Hiring** | Openings, candidates, interviews, offers; a hired candidate becomes an employee | You hire often enough to need it |

### Effort

With me building, expect about one to two hours of working time for each of phases 1 to 3. The five CRM phases were committed between about 25 minutes and two hours apart. Phase 6 is much larger and isn't estimated. Your review, writing down the leave policy and cleaning up the employee list will take longer than the building.

## Payroll

I recommend **exporting to a payroll provider (phase 5) and not calculating pay in FlowDesk**, at least for the first year. The rules changed several times in the past year alone:

- The four labour codes took effect on 21 November 2025 and the central rules on 8 May 2026. States add their own rules, and [their progress differs](https://www.praansconsultech.com/labour-codes) ([DLA Piper](https://knowledge.dlapiper.com/dlapiperknowledge/globalemploymentlatestdevelopments/2026/Key-considerations-of-the-notified-Central-Rules-under-Indias-Labour-Codes)).
- The PF wage ceiling is reported to have risen from ₹15,000 to ₹25,000 a month in [September 2026](https://www.corporateprofessionals.com/articles/epf-wage-ceiling-moves-to-%E2%82%B925000-key-changes-and-employer-impact/). The ESI limit is reported as [still ₹21,000](https://www.legal500.com/intelligence/india/employment-and-hr/esic-wage-ceiling-update).
- Salary TDS moved to section 392 of the Income-tax Act 2025. [Form 138](https://www.incometaxindia.gov.in/documents/d/guest/fn-138) replaces Form 24Q, and [Form 130](https://cleartax.in/s/tds-and-tcs-changes-from-april-2026) replaces Form 16.

If you do build it, rates and limits are stored with the date they start, never written into the code. It runs beside your current payroll for at least three months, and a chartered accountant checks the results. FlowDesk would prepare figures; it wouldn't pay salaries or file returns.

These points come from a web search on 29 December 2026, mostly law-firm and payroll-company pages. Check them with your accountant before relying on them.

## Backlog

**Phase 1**
- [x] HR-1: `hr` role, access fixed in code, and tests that try every HR route as an admin, manager, colleague and customer
- [x] HR-2: Employees, departments and numbering, linked to users
- [x] HR-3: Private details, encrypted, with a log of who opened them
- [x] HR-4: Reporting lines without loops, "my team" access, organisation chart
- [x] HR-5: Directory, employee page and *My details*, where people can suggest corrections
- [x] HR-6: Import, and HR tables kept out of clones, pulls, search, exports and AI tools
- [x] HR-7: Workspace switch, off by default, and made-up sample employees

**Phase 2**
- [x] HR-8: Leave types and their settings
- [x] HR-9: Balances as entries, monthly build-up and year-end carry-forward
- [x] HR-10: Requests that skip weekends and holidays, with half days and overlap warnings
- [x] HR-11: Manager's decision in the app and by email, with a stand-in when they're away
- [x] HR-12: Team calendar, reminders and a leave report
- [x] HR-13: Opening balances by import

**Phase 3**
- [x] HR-14: Checklist templates for joining and leaving
- [x] HR-15: IT request with subtasks, raised from a checklist
- [x] HR-16: Documents with expiry reminders
- [x] HR-17: Leaving: assets to return, tickets and reports to hand over, account switched off on the last day
- [x] HR-18: Retention periods and deletion

**Phase 4**
- [x] HR-19: Check in and out, with times brought in from a file
- [x] HR-20: Corrections, decided by the manager or HR
- [x] HR-21: Late, short and absent days, by the person's own calendar and leave
- [x] HR-22: Monthly summary for managers and HR, also as CSV

**Phase 5**
- [x] HR-23: A month's joiners, leavers, unpaid leave, absences and changes, as a file
- [x] HR-24: Payslips from the provider, added together and seen by each person alone

**Phase 6**
- [x] HR-25: Parts of pay, and rates entered with the day they start
- [x] HR-26: Each person's pay, encrypted, never set by themselves
- [x] HR-27: A month worked out, checked, finished and locked
- [x] HR-28: Payslips, and figures for PF, ESI, professional tax, income tax and the bank
- [ ] HR-29: Three months beside your current payroll, checked by an accountant (yours to do)

**Phase 7**
- [x] HR-30: Goals, for the person, those above them and HR
- [x] HR-31: Rounds of reviews with your own questions and ratings
- [x] HR-32: The person's part, the manager's part, and an answer
- [x] HR-33: Reminders, and how far everyone is

**Phase 8**
- [x] HR-34: Openings, each with a hiring manager
- [x] HR-35: Candidates with their CV, encrypted, deleted after the time you set
- [x] HR-36: Interviews, and what each interviewer thought
- [x] HR-37: Offers, and an accepted candidate made an employee

## Risks

| Risk | What we do |
| --- | --- |
| Private details are seen by the wrong person | Access fixed in code, tested route by route; every view of private details logged |
| Data crosses the network unencrypted | HTTPS before any real record |
| Everything is lost with one PC | Hosting that doesn't depend on this PC, and encrypted backups kept elsewhere, before real use |
| Wrong leave balances | Entries that can't be edited; HR compares the first month with your current records |
| Leave rules break the law | You confirm the policy with an adviser; FlowDesk applies what you enter |
| Personal data law | India's data protection duties are due to apply from [May 2027](https://www.taxmann.com/post/blog/analysis-indias-dpdp-act-and-rules/). Collect only what's needed, set retention, and update the privacy notice, which doesn't cover employees' HR data |
| The service desk suffers | The module is off until switched on, and shares no pages with tickets |

Each phase needs a database backup first, the full test run, and a pilot refresh only when you ask.

## Not included

Paying salaries, filing returns, fingerprint or face devices, location tracking, shift planning, expense claims, training courses, and using AI to judge people or candidates.

## Decisions needed

**Before phase 1**
1. **Who gets the `hr` role first?** Ideally not the person who runs the server.
2. **How many employees, and in which states?** This affects holidays now and payroll later.
3. **Where are employee records today?** A spreadsheet can be imported.

**Before phase 2**
4. **What is your leave policy?** Types, days per year, how they build up, carry-forward, and when the leave year starts. The plan assumes April to March.
5. **Who approves leave?** The plan assumes the direct manager only, with HR able to step in.

**Before real data**
6. **Where will it be hosted, with HTTPS?**

**Before phase 5**
7. **Who runs payroll today, and what file do they need?**
