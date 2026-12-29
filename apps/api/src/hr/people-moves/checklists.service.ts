import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../../access/access.service.js';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { assets, checklists, checklistTasks, checklistTemplates, deals, departments, employees, groups, subtasks, tickets, users, type ChecklistStep } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { SubtasksService } from '../../subtasks/subtasks.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import { TicketsService } from '../../tickets/tickets.service.js';
import type { User } from '../../users/user.js';
import { EmployeesService } from '../employees.service.js';
import { hrPeople, lockHr, logHr } from '../hr-people.service.js';
import { plusDays } from '../leave/leave-days.js';
import type { StartChecklistDto, TemplateDto } from './checklists.schemas.js';

const today = () => dayIn(new Date());
const step = (title: string, owner: ChecklistStep['owner'], days: number): ChecklistStep => ({ title, owner, days, groupId: null });
/** To start from; HR changes them. */
const STARTER: Pick<TemplateDto, 'kind' | 'name' | 'steps'>[] = [
  {
    kind: 'joining',
    name: 'New joiner',
    steps: [
      step('Collect the signed contract and identity documents', 'hr', -7),
      step('Create the account and email address', 'it', -3),
      step('Prepare a laptop and other equipment', 'it', -3),
      step('Plan the first week', 'manager', -3),
      step('Read My details and tell HR what’s wrong', 'employee', 2),
      step('Talk about how the first week went', 'manager', 5),
      step('Check in after the first month', 'hr', 30),
    ],
  },
  {
    kind: 'leaving',
    name: 'Leaver',
    steps: [
      step('Hand open work over to someone else', 'manager', -5),
      step('Have an exit conversation', 'hr', -3),
      step('Collect the laptop and other equipment', 'it', 0),
      step('Remove access to systems outside FlowDesk', 'it', 0),
      step('Return the ID card and keys', 'employee', 0),
      step('Send the final settlement to payroll', 'hr', 0),
    ],
  },
];

const managers = alias(employees, 'managers');
const managerAccounts = alias(users, 'manager_accounts');
/** IT's tasks are subtasks: done when those are, wherever they're worked. */
const DONE = sql<boolean>`(${checklistTasks.doneAt} is not null or coalesce(${subtasks.status} in ('complete', 'cancelled'), false))`;
/** The manager's account, when there's one that works. */
const REACHABLE = sql`(${managerAccounts.active} and ${managers.status} <> 'left')`;

/**
 * What has to happen when someone joins or leaves: tasks for HR, their manager, themselves and IT.
 * IT's become subtasks of one request, so they're worked like everything else on the desk.
 */
@Injectable()
export class ChecklistsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly people: EmployeesService,
    private readonly tickets: TicketsService,
    private readonly subtasksService: SubtasksService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- templates

  templates() {
    return this.db.select().from(checklistTemplates).where(inOrg(checklistTemplates.orgId)).orderBy(asc(checklistTemplates.kind), asc(sql`lower(${checklistTemplates.name})`));
  }

  /** The desk's groups: HR people needn't have access to the Groups page. */
  groups() {
    return this.db.select({ id: groups.id, name: groups.name }).from(groups).where(inOrg(groups.orgId)).orderBy(asc(groups.name));
  }

  async saveTemplate(user: User, input: TemplateDto, id?: string) {
    await this.checkGroups(input.steps);
    await this.db.transaction(async (tx) => {
      if (id) {
        const [row] = await tx.update(checklistTemplates).set(input).where(and(eq(checklistTemplates.id, id), inOrg(checklistTemplates.orgId))).returning({ id: checklistTemplates.id });
        if (!row) throw new NotFoundException('No such checklist');
      } else await tx.insert(checklistTemplates).values({ ...input, orgId: orgId() });
      await logHr(tx, user, id ? 'checklist_changed' : 'checklist_added', null, { name: { from: null, to: input.name } });
    });
    return this.templates();
  }

  async addStarter(user: User, groupId: string) {
    if ((await this.templates()).length) throw new ConflictException('There are checklists here already');
    for (const t of STARTER) await this.saveTemplate(user, { ...t, active: true, steps: t.steps.map((s) => (s.owner === 'it' ? { ...s, groupId } : s)) });
    return this.templates();
  }

  async removeTemplate(user: User, id: string) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.delete(checklistTemplates).where(and(eq(checklistTemplates.id, id), inOrg(checklistTemplates.orgId))).returning({ name: checklistTemplates.name });
      if (!row) throw new NotFoundException('No such checklist');
      await logHr(tx, user, 'checklist_removed', null, { name: { from: row.name, to: null } });
    });
    return this.templates();
  }

  private async checkGroups(steps: ChecklistStep[]) {
    const wanted = [...new Set(steps.flatMap((s) => (s.owner === 'it' ? [s.groupId] : [])))];
    if (wanted.some((id) => !id)) throw new BadRequestException('Choose the group that does each of IT’s tasks');
    const found = wanted.length ? await this.db.select({ id: groups.id }).from(groups).where(and(inOrg(groups.orgId), inArray(groups.id, wanted as string[]))) : [];
    if (found.length !== wanted.length) throw new BadRequestException('One of the groups is no longer here: change the checklist first');
  }

  // ---------------------------------------------------------------- starting one

  async start(user: User, ref: string, { templateId, day: given }: StartChecklistDto) {
    const { employee } = await this.people.open(user, ref);
    const [template] = await this.db.select().from(checklistTemplates).where(and(eq(checklistTemplates.id, templateId), inOrg(checklistTemplates.orgId)));
    if (!template?.active) throw new BadRequestException('No such checklist');
    const day = given ?? (template.kind === 'joining' ? employee.joinedOn : employee.lastWorkingDay);
    if (!day) throw new BadRequestException(template.kind === 'joining' ? 'Give them a joining date first' : 'Give them a last working day first');
    const [open] = await this.db.select({ id: checklists.id }).from(checklists).where(and(eq(checklists.employeeId, employee.id), eq(checklists.kind, template.kind), eq(checklists.day, day)));
    if (open) throw new ConflictException('That checklist has been started already');
    await this.checkGroups(template.steps);

    const forIt = template.steps.filter((s) => s.owner === 'it');
    const ticket = forIt.length ? await this.tickets.create(user, { type: 'service_request', title: `${template.kind === 'joining' ? 'New joiner' : 'Leaver'}: ${employee.name}`, description: await this.brief(employee, template.kind, day) }) : null;
    const raised = new Map<ChecklistStep, string>();
    for (const s of forIt) raised.set(s, await this.subtasksService.raise(user, ticket!.id, { title: `${s.title} (by ${plusDays(day, s.days)})`, assignedGroupId: s.groupId! }));

    await this.db.transaction(async (tx) => {
      const [list] = await tx.insert(checklists).values({ orgId: orgId(), employeeId: employee.id, kind: template.kind, name: template.name, day, ticketId: ticket?.id ?? null }).returning();
      await tx.insert(checklistTasks).values(template.steps.map((s, i) => ({ orgId: orgId(), checklistId: list.id, title: s.title, owner: s.owner, dueOn: plusDays(day, s.days), subtaskId: raised.get(s) ?? null, sortOrder: i })));
      await logHr(tx, user, 'checklist_started', employee.id, { name: { from: null, to: template.name } });
      const theirs = template.steps.some((s) => s.owner === 'employee') ? employee.userId : null;
      const manager = template.steps.some((s) => s.owner === 'manager') ? await this.managerOf(employee.managerId) : null;
      const userIds = [manager, theirs].filter((id): id is string => !!id && id !== user.id);
      if (userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'checklist_started', hrId: list.id, userIds });
    });
    return this.ofEmployee(user, employee.id);
  }

  /** What IT needs to know, and no more: nothing private, and not why someone leaves. */
  private async brief(e: { name: string; jobTitle: string; location: string; departmentId: string | null; managerId: string | null; userId: string | null; workEmail: string | null }, kind: 'joining' | 'leaving', day: string) {
    const [department] = e.departmentId ? await this.db.select({ name: departments.name }).from(departments).where(eq(departments.id, e.departmentId)) : [];
    const [manager] = e.managerId ? await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, e.managerId)) : [];
    const theirs = kind === 'leaving' && e.userId ? await this.assetsOf(e.userId) : [];
    return [
      `${kind === 'joining' ? 'First day' : 'Last working day'}: ${day}`,
      e.jobTitle && `Job: ${e.jobTitle}`,
      department && `Department: ${department.name}`,
      e.location && `Location: ${e.location}`,
      manager && `Manager: ${manager.name}`,
      e.workEmail && `Work email: ${e.workEmail}`,
      theirs.length && `To collect: ${theirs.map((a) => `${a.tag} ${a.name}`).join(', ')}`,
      kind === 'leaving' && 'Their FlowDesk account is switched off after their last day.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private assetsOf(userId: string) {
    return this.db.select({ id: assets.id, tag: assets.tag, name: assets.name }).from(assets).where(and(inOrg(assets.orgId), eq(assets.ownerId, userId), ne(assets.status, 'retired'))).orderBy(asc(assets.tag));
  }

  private async managerOf(id: string | null) {
    if (!id) return null;
    const [row] = await this.db.select({ userId: users.id }).from(employees).innerJoin(users, eq(users.id, employees.userId)).where(and(eq(employees.id, id), eq(users.active, true), ne(employees.status, 'left')));
    return row?.userId ?? null;
  }

  // ---------------------------------------------------------------- working through them

  /** For HR and those above them, everything; for the person themselves, their own tasks. */
  async ofEmployee(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level === 'colleague') throw new ForbiddenException('Only HR, their managers and they themselves see this');
    const lists = await this.db
      .select({ id: checklists.id, kind: checklists.kind, name: checklists.name, day: checklists.day, request: tickets.number })
      .from(checklists)
      .leftJoin(tickets, eq(tickets.id, checklists.ticketId))
      .where(eq(checklists.employeeId, employee.id))
      .orderBy(desc(checklists.day));
    const tasks = lists.length ? await this.tasks(user, and(inArray(checklistTasks.checklistId, lists.map((l) => l.id)), level === 'self' ? eq(checklistTasks.owner, 'employee') : undefined)) : [];
    return lists.map((l) => ({ ...l, tasks: tasks.filter((t) => t.checklistId === l.id) }));
  }

  /** What's waiting for the person asking. */
  async mine(user: User) {
    return this.tasks(user, and(sql`not ${DONE}`, this.owned(user)));
  }

  async finish(user: User, id: string, done: boolean) {
    const [task] = await this.tasks(user, eq(checklistTasks.id, id));
    if (!task) throw new NotFoundException('No such task');
    if (!task.yours && !this.access.isHr(user)) throw new ForbiddenException('This isn’t yours to finish');
    if (task.subtask) throw new BadRequestException(`IT finishes this one, on ${task.subtask}`);
    await this.db.update(checklistTasks).set({ doneAt: done ? new Date() : null, doneByName: done ? user.name : null }).where(eq(checklistTasks.id, id));
    return (await this.tasks(user, eq(checklistTasks.id, id)))[0];
  }

  /** HR's own tasks, and a manager's when there's no manager to do them, are HR's. */
  private owned(user: User): SQL {
    const hr = this.access.isHr(user) ? sql`or ${checklistTasks.owner} = 'hr' or (${checklistTasks.owner} = 'manager' and not coalesce(${REACHABLE}, false))` : sql``;
    return sql`((${checklistTasks.owner} = 'employee' and ${employees.userId} = ${user.id}) or (${checklistTasks.owner} = 'manager' and ${managers.userId} = ${user.id} and ${managers.status} <> 'left') ${hr})`;
  }

  private tasks(user: User, where: SQL | undefined) {
    return this.db
      .select({
        id: checklistTasks.id,
        checklistId: checklistTasks.checklistId,
        kind: checklists.kind,
        title: checklistTasks.title,
        owner: checklistTasks.owner,
        dueOn: checklistTasks.dueOn,
        done: DONE,
        doneBy: checklistTasks.doneByName,
        subtask: subtasks.number,
        yours: sql<boolean>`${this.owned(user)}`,
        employee: { number: employees.number, name: employees.name },
      })
      .from(checklistTasks)
      .innerJoin(checklists, eq(checklists.id, checklistTasks.checklistId))
      .innerJoin(employees, eq(employees.id, checklists.employeeId))
      .leftJoin(managers, eq(managers.id, employees.managerId))
      .leftJoin(managerAccounts, eq(managerAccounts.id, managers.userId))
      .leftJoin(subtasks, eq(subtasks.id, checklistTasks.subtaskId))
      .where(and(inOrg(checklistTasks.orgId), where))
      .orderBy(asc(checklistTasks.dueOn), asc(checklistTasks.sortOrder))
      .limit(500);
  }

  /** One email a task, on the day it's due. IT's follow their own SLAs. */
  async remind(day = today()) {
    const due = await this.db
      .select({ id: checklistTasks.id, owner: checklistTasks.owner, employee: employees.userId, managerId: employees.managerId })
      .from(checklistTasks)
      .innerJoin(checklists, eq(checklists.id, checklistTasks.checklistId))
      .innerJoin(employees, eq(employees.id, checklists.employeeId))
      .where(and(inOrg(checklistTasks.orgId), isNull(checklistTasks.doneAt), isNull(checklistTasks.remindedAt), ne(checklistTasks.owner, 'it'), lte(checklistTasks.dueOn, day)));
    for (const t of due) {
      const one = t.owner === 'employee' ? t.employee : t.owner === 'manager' ? await this.managerOf(t.managerId) : null;
      const userIds = one ? [one] : t.owner === 'employee' ? [] : await hrPeople(this.db);
      await this.db.transaction(async (tx) => {
        const [mine] = await tx.update(checklistTasks).set({ remindedAt: new Date() }).where(and(eq(checklistTasks.id, t.id), isNull(checklistTasks.remindedAt))).returning({ id: checklistTasks.id });
        if (mine && userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'task_due', hrId: t.id, userIds });
      });
    }
    return due.length;
  }

  /** For the emails: nothing about someone no longer there, or a task that's done. */
  async forMail(where: 'list' | 'task', id: string) {
    const [row] = await this.db
      .select({ kind: checklists.kind, day: checklists.day, name: employees.name, title: checklistTasks.title, dueOn: checklistTasks.dueOn })
      .from(checklistTasks)
      .innerJoin(checklists, eq(checklists.id, checklistTasks.checklistId))
      .innerJoin(employees, eq(employees.id, checklists.employeeId))
      .where(and(inOrg(checklists.orgId), isNull(checklistTasks.doneAt), where === 'list' ? eq(checklists.id, id) : eq(checklistTasks.id, id)))
      .limit(1);
    return row;
  }

  // ---------------------------------------------------------------- handing over

  /** What someone still holds here. Numbers of tickets only: HR needn't see what they say. */
  async handover(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level !== 'hr' && level !== 'manager') throw new ForbiddenException('Only HR and their managers see this');
    const reports = await this.db.select({ number: employees.number, name: employees.name }).from(employees).where(and(eq(employees.managerId, employee.id), ne(employees.status, 'left'))).orderBy(asc(employees.name));
    const id = employee.userId;
    if (!id) return { account: null, assets: [], tickets: [], subtasks: [], groups: [], deals: [], reports };
    const [account] = await this.db.select({ active: users.active }).from(users).where(eq(users.id, id));
    const [theirAssets, theirTickets, theirSubtasks, theirGroups, theirDeals] = await Promise.all([
      this.assetsOf(id),
      this.db.select({ number: tickets.number }).from(tickets).where(and(inOrg(tickets.orgId), eq(tickets.assigneeId, id), sql`${tickets.status} not in ('resolved', 'closed', 'rejected')`)).orderBy(asc(tickets.number)).limit(100),
      this.db.select({ number: subtasks.number }).from(subtasks).where(and(inOrg(subtasks.orgId), eq(subtasks.assigneeId, id), sql`${subtasks.status} not in ('complete', 'cancelled')`)).orderBy(asc(subtasks.number)).limit(100),
      this.db.select({ name: groups.name }).from(groups).where(and(inOrg(groups.orgId), eq(groups.managerId, id))).orderBy(asc(groups.name)),
      this.db.select({ number: deals.number }).from(deals).where(and(inOrg(deals.orgId), eq(deals.ownerId, id), isNull(deals.closedAt))).orderBy(asc(deals.number)).limit(100),
    ]);
    return { account, assets: theirAssets, tickets: theirTickets.map((t) => t.number), subtasks: theirSubtasks.map((t) => t.number), groups: theirGroups.map((g) => g.name), deals: theirDeals.map((d) => d.number), reports };
  }

  /** Everyone who reports to someone, to a new manager. One of them may be it: they take the leaver's place. */
  async moveReports(user: User, ref: string, managerRef: string) {
    const { employee } = await this.people.open(user, ref);
    const { employee: next } = await this.people.open(user, managerRef);
    if (next.id === employee.id || next.status === 'left') throw new BadRequestException('Choose someone else who works here');
    await this.db.transaction(async (tx) => {
      await lockHr(tx);
      const reports = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.managerId, employee.id), ne(employees.status, 'left')));
      const promoted = reports.some((r) => r.id === next.id);
      if (!promoted) {
        const [below] = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.id, next.id), this.people.below(employee.id)));
        if (below) throw new BadRequestException(`${next.name} reports to one of them. Choose one of the people who report to ${employee.name}, or someone outside the team.`);
      }
      for (const r of reports) {
        const managerId = r.id === next.id ? employee.managerId : next.id;
        await tx.update(employees).set({ managerId }).where(eq(employees.id, r.id));
        await logHr(tx, user, 'updated', r.id, { managerId: { from: employee.name, to: r.id === next.id ? null : next.name } });
      }
    });
    return this.handover(user, employee.id);
  }
}

