import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { departments, employees, users } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { readEmployees, type EmployeeRow, type Problem } from './employee-import.js';
import { EmployeesService } from './employees.service.js';
import { lockHr, type Tx } from './hr-people.service.js';

export interface EmployeeImportResult {
  /** False when the file had problems: then nobody was added. */
  ok: boolean;
  problems: Problem[];
  created: { line: number; name: string; manager: string | null; department: string; account: boolean }[];
  /** People whose work email is on a record already: left as they are. */
  skipped: { line: number; name: string }[];
  /** Departments the file names that weren't here. */
  newDepartments: string[];
}

/** Adds everyone in a file, all or none, with their managers, departments, accounts and private details. */
@Injectable()
export class EmployeeImportService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly employeesService: EmployeesService,
  ) {}

  async import(user: User, csv: string, dryRun: boolean): Promise<EmployeeImportResult> {
    const { rows, problems } = readEmployees(csv);
    if (problems.length) return { ok: false, problems, created: [], skipped: [], newDepartments: [] };
    return this.db.transaction(async (tx) => {
      await lockHr(tx);
      const here = await tx.select({ id: employees.id, number: employees.number, workEmail: employees.workEmail, name: employees.name, status: employees.status, userId: employees.userId }).from(employees).where(inOrg(employees.orgId));
      const known = new Map(here.flatMap((e) => [[e.number, e] as const, ...(e.workEmail ? [[e.workEmail, e] as const] : [])]));
      const fresh = rows.filter((r) => !r.workEmail || !known.has(r.workEmail));
      const skipped = rows.filter((r) => !fresh.includes(r)).map(({ line, name }) => ({ line, name }));
      const inFile = new Map(fresh.flatMap((r) => (r.workEmail ? [[r.workEmail, r] as const] : [])));

      for (const r of fresh) {
        if (!r.manager) continue;
        const manager = known.get(r.manager);
        const bad = (message: string) => problems.push({ line: r.line, name: r.name, message });
        if (!manager && !inFile.has(r.manager)) bad('Their manager isn’t in this file or on a record here');
        else if (manager?.status === 'left') bad('Their manager has left');
        // Someone new can only be in a loop made of new people: walk up through the file.
        const passed = new Set<EmployeeRow>();
        for (let at: EmployeeRow | undefined = r; at; at = at.manager ? inFile.get(at.manager) : undefined) {
          if (passed.has(at)) {
            if (at === r) bad('They report to themselves, or to someone who reports to them');
            break;
          }
          passed.add(at);
        }
      }

      const taken = new Set(here.map((e) => e.userId));
      const emails = [...inFile.keys()];
      const accounts = emails.length
        ? await tx
            .select({ id: users.id, email: users.email })
            .from(users)
            .where(and(inOrg(users.orgId), inArray(users.email, emails), sql`not ('customer' = any(${users.roles}))`))
        : [];
      const accountOf = new Map(accounts.filter((a) => !taken.has(a.id)).map((a) => [a.email, a.id]));
      const departmentOf = new Map((await tx.select({ id: departments.id, name: departments.name }).from(departments).where(inOrg(departments.orgId))).map((d) => [d.name.toLowerCase(), d.id]));
      const added = new Map<string, string>();
      for (const { department: d } of fresh) if (d && !departmentOf.has(d.toLowerCase()) && !added.has(d.toLowerCase())) added.set(d.toLowerCase(), d);
      const newDepartments = [...added.values()];
      const result: EmployeeImportResult = {
        ok: !problems.length,
        problems,
        created: problems.length
          ? []
          : fresh.map((r) => ({
              line: r.line,
              name: r.name,
              manager: r.manager ? (known.get(r.manager)?.name ?? inFile.get(r.manager)?.name ?? null) : null,
              department: r.department,
              account: !!r.workEmail && accountOf.has(r.workEmail),
            })),
        skipped,
        newDepartments,
      };
      if (problems.length || dryRun) return result;
      if (newDepartments.length)
        for (const d of await tx
          .insert(departments)
          .values(newDepartments.map((name) => ({ orgId: orgId(), name })))
          .returning({ id: departments.id, name: departments.name }))
          departmentOf.set(d.name.toLowerCase(), d.id);
      await this.add(tx, user, fresh, { departmentOf, accountOf, known: new Map([...known].map(([k, e]) => [k, e.id])) });
      return result;
    });
  }

  private async add(tx: Tx, user: User, rows: EmployeeRow[], found: Record<'departmentOf' | 'accountOf' | 'known', Map<string, string>>) {
    const made = new Map<EmployeeRow, string>();
    const { known } = found;
    for (const r of rows) {
      const { line: _line, department, manager: _manager, details, ...values } = r;
      const id = await this.employeesService.insert(tx, user, {
        ...values,
        departmentId: department ? found.departmentOf.get(department.toLowerCase()) : null,
        userId: r.workEmail ? found.accountOf.get(r.workEmail) : null,
      });
      made.set(r, id);
      if (r.workEmail) known.set(r.workEmail, id);
      if (Object.keys(details).length) await this.employeesService.savePrivate(tx, id, details);
    }
    // Managers last, as they may come after the people who report to them.
    for (const [r, id] of made) if (r.manager) await tx.update(employees).set({ managerId: known.get(r.manager) }).where(eq(employees.id, id));
  }
}
