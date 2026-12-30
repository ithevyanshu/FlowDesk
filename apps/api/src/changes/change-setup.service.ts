import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt, lt, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { auditLog, blackoutWindows, changeSettings, changeTemplates, groupMembers, groups, users, type ChangeType } from '../database/schema.js';
import { AssignmentService } from '../routing/assignment.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { hasRole, isStaff, type User } from '../users/user.js';
import { ChangePolicy } from './change.policy.js';
import { cleanServices, type Window } from './change-workflow.js';
import type { BlackoutDto, ChangeSettingsDto, TemplateDto } from './changes.schemas.js';

type Entity = 'change_template' | 'blackout_window' | 'change_settings';

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

/** How changes are run here: who approves them, the standard templates and the blackout windows. */
@Injectable()
export class ChangeSetupService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly assignment: AssignmentService,
  ) {}

  // ---------------------------------------------------------------- boards

  async settings() {
    const row = await this.db.query.changeSettings.findFirst({ where: inOrg(changeSettings.orgId) });
    const { orgId: _o, updatedAt: _u, ...settings } = row ?? { orgId: '', updatedAt: null, boardGroupId: null, boardApprovals: null, emergencyGroupId: null, emergencyApprovals: 1 };
    return settings;
  }

  async updateSettings(user: User, input: ChangeSettingsDto) {
    await this.authorizationService.authorize(ChangePolicy, 'manage', user);
    for (const id of [input.boardGroupId, input.emergencyGroupId]) if (id) await this.assignment.group(id);
    const before = await this.settings();
    const changes = diff(before, input);
    if (!Object.keys(changes).length) return before;
    await this.db.transaction(async (tx) => {
      await tx
        .insert(changeSettings)
        .values({ orgId: orgId(), ...before, ...input })
        .onConflictDoUpdate({ target: changeSettings.orgId, set: { ...input, updatedAt: new Date() } });
      await this.audit(tx, 'change_settings', orgId(), user.id, 'updated', changes);
    });
    return this.settings();
  }

  /**
   * The board for a kind of change, and who on it decides: its active members, except the person
   * who raised the change. Null when no group has been chosen, so nobody has to approve.
   */
  async board(type: ChangeType, raisedById: string) {
    const s = await this.settings();
    const groupId = type === 'emergency' ? (s.emergencyGroupId ?? s.boardGroupId) : s.boardGroupId;
    if (!groupId) return null;
    const needed = type === 'emergency' ? s.emergencyApprovals : s.boardApprovals;
    const [group] = await this.db.select({ name: groups.name }).from(groups).where(and(eq(groups.id, groupId), inOrg(groups.orgId)));
    const members = await this.db
      .select({ id: users.id, name: users.name, roles: users.roles })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, groupId), eq(users.active, true)))
      .orderBy(asc(users.name));
    return { name: group.name, needed, members: members.filter((m) => m.id !== raisedById && (isStaff(m) || hasRole(m, 'change_manager'))) };
  }

  // ---------------------------------------------------------------- templates

  templates() {
    return this.db
      .select({ template: changeTemplates, groupName: groups.name })
      .from(changeTemplates)
      .leftJoin(groups, eq(groups.id, changeTemplates.assignedGroupId))
      .where(inOrg(changeTemplates.orgId))
      .orderBy(asc(changeTemplates.name))
      .then((rows) => rows.map(({ template, groupName }) => ({ ...template, groupName })));
  }

  async template(id: string) {
    const row = await this.db.query.changeTemplates.findFirst({ where: and(eq(changeTemplates.id, id), inOrg(changeTemplates.orgId)) });
    if (!row) throw new NotFoundException('Template not found');
    return row;
  }

  /** A template a new standard change may follow, or 400. */
  async approvedTemplate(id: string) {
    const row = await this.db.query.changeTemplates.findFirst({ where: and(eq(changeTemplates.id, id), inOrg(changeTemplates.orgId)) });
    if (!row?.approved) throw new BadRequestException('A standard change follows an approved template');
    return row;
  }

  async saveTemplate(user: User, id: string | null, input: TemplateDto) {
    await this.authorizationService.authorize(ChangePolicy, 'manage', user);
    if (input.assignedGroupId) await this.assignment.group(input.assignedGroupId);
    const values = { ...input, services: cleanServices(input.services) };
    const before = id ? await this.template(id) : null;
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = before
          ? await tx.update(changeTemplates).set(values).where(eq(changeTemplates.id, before.id)).returning()
          : await tx
              .insert(changeTemplates)
              .values({ orgId: orgId(), ...values })
              .returning();
        await this.audit(tx, 'change_template', row.id, user.id, before ? 'updated' : 'created', before ? diff(before, values) : { name: { from: null, to: row.name } });
        return row;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`There is already a template called ${input.name}`);
      throw e;
    }
  }

  // ---------------------------------------------------------------- blackouts

  blackouts() {
    return this.db.select().from(blackoutWindows).where(inOrg(blackoutWindows.orgId)).orderBy(asc(blackoutWindows.startsAt));
  }

  /** Blackouts sharing any moment with a window. */
  blackoutsDuring({ start, end }: Window) {
    return this.db
      .select({ id: blackoutWindows.id, name: blackoutWindows.name, reason: blackoutWindows.reason, startsAt: blackoutWindows.startsAt, endsAt: blackoutWindows.endsAt })
      .from(blackoutWindows)
      .where(and(inOrg(blackoutWindows.orgId), lt(blackoutWindows.startsAt, end), gt(blackoutWindows.endsAt, start)))
      .orderBy(asc(blackoutWindows.startsAt));
  }

  async saveBlackout(user: User, id: string | null, input: BlackoutDto) {
    await this.authorizationService.authorize(ChangePolicy, 'manage', user);
    const before = id ? await this.blackout(id) : null;
    return this.db.transaction(async (tx) => {
      const [row] = before
        ? await tx.update(blackoutWindows).set(input).where(eq(blackoutWindows.id, before.id)).returning()
        : await tx
            .insert(blackoutWindows)
            .values({ orgId: orgId(), ...input })
            .returning();
      await this.audit(tx, 'blackout_window', row.id, user.id, before ? 'updated' : 'created', before ? diff(before, input) : { name: { from: null, to: row.name } });
      return row;
    });
  }

  async removeBlackout(user: User, id: string) {
    await this.authorizationService.authorize(ChangePolicy, 'manage', user);
    const row = await this.blackout(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(blackoutWindows).where(eq(blackoutWindows.id, row.id));
      await this.audit(tx, 'blackout_window', row.id, user.id, 'deleted', { name: { from: row.name, to: null } });
    });
  }

  private async blackout(id: string) {
    const row = await this.db.query.blackoutWindows.findFirst({ where: and(eq(blackoutWindows.id, id), inOrg(blackoutWindows.orgId)) });
    if (!row) throw new NotFoundException('Blackout window not found');
    return row;
  }

  /** Every service name used on changes and templates, to suggest while typing. */
  async serviceNames() {
    const { rows } = await this.db.execute<{ name: string }>(sql`
      select min(s) as name from (
        select unnest(services) s from changes where org_id = ${orgId()}
        union all select unnest(services) from change_templates where org_id = ${orgId()}
      ) x group by lower(s) order by lower(min(s)) limit 200`);
    return rows.map((r) => r.name);
  }

  private audit(tx: Pick<Db, 'insert'>, entityType: Entity, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType, entityId, actorId, action, changes });
  }
}

/** What an edit changes: only the keys it gives, and only where they differ. */
function diff(before: object, input: object) {
  const was = before as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(input)
      .filter(([k, v]) => v !== undefined && JSON.stringify(v) !== JSON.stringify(was[k] ?? null))
      .map(([k, v]) => [k, { from: was[k] ?? null, to: v as unknown }]),
  );
}
