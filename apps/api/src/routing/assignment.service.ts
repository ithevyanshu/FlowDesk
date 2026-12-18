import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { groups, users } from '../database/schema.js';
import { inOrg } from '../tenancy/tenant.js';
import { isStaff } from '../users/user.js';
import { RoutingService } from './routing.service.js';

type Ref = { id: string; name: string };
type Changes = Record<string, { from: unknown; to: unknown }>;
interface Assigned {
  assignedGroupId?: string | null;
  assigneeId?: string | null;
}

/** Who has a problem, change or other desk record: a group, and an active agent in it. */
@Injectable()
export class AssignmentService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly routing: RoutingService,
  ) {}

  async group(id: string): Promise<Ref> {
    const group = await this.db.query.groups.findFirst({ where: and(eq(groups.id, id), inOrg(groups.orgId)) });
    if (!group) throw new BadRequestException('Group not found');
    return { id: group.id, name: group.name };
  }

  /** An active agent, in the record's group when it has one. */
  async assignee(userId: string, group: Ref | null): Promise<Ref> {
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
    if (!person?.active || !isStaff(person)) throw new BadRequestException('Assignee must be an active agent');
    if (group && !(await this.routing.isMember(group.id, person.id))) throw new BadRequestException(`${person.name} is not a member of ${group.name}`);
    return { id: person.id, name: person.name };
  }

  /**
   * The group and assignee columns an edit sets, and what the history says of them. Moving a record
   * to a group its assignee isn't in hands it to that group's queue.
   */
  async change(input: Assigned, before: { group: Ref | null; assignee: Ref | null }): Promise<{ set: Assigned; changes: Changes }> {
    const set: Assigned = {};
    const changes: Changes = {};
    let group = before.group;
    if (input.assignedGroupId !== undefined && input.assignedGroupId !== (before.group?.id ?? null)) {
      group = input.assignedGroupId ? await this.group(input.assignedGroupId) : null;
      set.assignedGroupId = group?.id ?? null;
      changes.group = { from: before.group?.name ?? null, to: group?.name ?? null };
    }
    if (input.assigneeId !== undefined && input.assigneeId !== (before.assignee?.id ?? null)) {
      const person = input.assigneeId ? await this.assignee(input.assigneeId, group) : null;
      set.assigneeId = person?.id ?? null;
      changes.assignee = { from: before.assignee?.name ?? null, to: person?.name ?? null };
    } else if (changes.group && group && before.assignee && !(await this.routing.isMember(group.id, before.assignee.id))) {
      set.assigneeId = null;
      changes.assignee = { from: before.assignee.name, to: null };
    }
    return { set, changes };
  }
}
