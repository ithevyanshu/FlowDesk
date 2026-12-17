import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { CredentialsService } from '../auth/credentials.service.js';
import type { Db } from '../database/db.js';
import { inOrg } from '../tenancy/tenant.js';
import { groups } from '../database/schema.js';
import { RoutingService } from '../routing/routing.service.js';
import { readImport, temporaryPassword, type ImportProblem } from './user-import.js';
import { UsersRepository } from './users.repository.js';

export interface ImportResult {
  /** False when the file had problems: then nobody was created. */
  ok: boolean;
  problems: ImportProblem[];
  created: { line: number; name: string; email: string; roles: string[]; group: string | null; temporaryPassword: string }[];
  /** People who already have an account: left as they are. */
  skipped: { line: number; email: string }[];
}

/** Creates the accounts in an import file, all or none, each with a one-time temporary password. */
@Injectable()
export class UserImportService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly credentialsService: CredentialsService,
    private readonly usersRepository: UsersRepository,
    private readonly routingService: RoutingService,
  ) {}

  async import(actorId: string, csv: string, dryRun: boolean): Promise<ImportResult> {
    const allGroups = await this.db.select({ id: groups.id, name: groups.name }).from(groups).where(inOrg(groups.orgId));
    const { rows, problems } = readImport(
      csv,
      allGroups.map((g) => g.name),
    );
    const result: ImportResult = { ok: problems.length === 0, problems, created: [], skipped: [] };
    const fresh = [];
    for (const row of rows) {
      if (await this.usersRepository.findByEmail(row.email)) result.skipped.push({ line: row.line, email: row.email });
      else fresh.push(row);
    }
    if (!result.ok || dryRun) {
      // A check: say who would be created, without passwords.
      result.created = result.ok ? fresh.map((r) => ({ ...r, temporaryPassword: '' })) : [];
      return result;
    }
    for (const row of fresh) {
      const password = temporaryPassword();
      const user = await this.credentialsService.register({ email: row.email, name: row.name, password, roles: row.roles, temporary: true });
      const group = allGroups.find((g) => g.name === row.group);
      if (group) await this.routingService.addMember(actorId, group.id, user.id);
      result.created.push({ ...row, temporaryPassword: password });
    }
    return result;
  }
}
