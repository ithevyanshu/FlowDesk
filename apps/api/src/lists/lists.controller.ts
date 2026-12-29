import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../database/db.js';
import { auditLog, listLayouts } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { ListsPolicy } from './lists.policy.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

/** Layouts have no id of their own; the audit entry's changes name the list. */
const LIST_ENTITY = '00000000-0000-0000-0000-000000000000';
const listKey = z.string().regex(/^[a-z][a-z0-9-]{1,40}$/);
const layoutSchema = z.object({ columns: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]{0,40}$/)).min(1).max(100) }).strict();

/**
 * Which columns each list shows, for everyone. The web app owns the column names, so the
 * server only keeps the choice; a name the app no longer knows is skipped when it shows the list.
 */
@Controller('list-layouts')
export class ListsController {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly recorder: ConfigRecorder,
  ) {}

  @Get()
  @Can.Anyone()
  async all() {
    const rows = await this.db.select({ list: listLayouts.list, columns: listLayouts.columns }).from(listLayouts).where(inOrg(listLayouts.orgId));
    return Object.fromEntries(rows.map((r) => [r.list, r.columns]));
  }

  @Put(':list')
  @Can(ListsPolicy, 'configure')
  async save(@CurrentUser('id') actorId: string, @Param('list', { schema: listKey }) list: string, @Body({ schema: layoutSchema }) body: z.infer<typeof layoutSchema>) {
    const columns = [...new Set(body.columns)];
    const before = await this.db.query.listLayouts.findFirst({ where: and(eq(listLayouts.list, list), inOrg(listLayouts.orgId)) });
    await this.db.transaction(async (tx) => {
      await tx
        .insert(listLayouts)
        .values({ orgId: orgId(), list, columns, updatedById: actorId })
        .onConflictDoUpdate({ target: [listLayouts.orgId, listLayouts.list], set: { columns, updatedById: actorId, updatedAt: new Date() } });
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'list_layout',
        entityId: LIST_ENTITY,
        actorId,
        action: 'updated',
        changes: { [list]: { from: before?.columns ?? null, to: columns } },
      });
      await this.recorder.record(actorId, 'list_layouts', list, tx);
    });
    return { list, columns };
  }

  /** Back to the columns the app shows by default. */
  @Delete(':list')
  @HttpCode(204)
  @Can(ListsPolicy, 'configure')
  async reset(@CurrentUser('id') actorId: string, @Param('list', { schema: listKey }) list: string) {
    const snap = await this.recorder.before('list_layouts', list);
    const removed = await this.db.delete(listLayouts).where(and(eq(listLayouts.list, list), inOrg(listLayouts.orgId))).returning();
    if (removed.length) {
      await this.recorder.recordDelete(actorId, 'list_layouts', list, snap);
      await this.db.insert(auditLog).values({ orgId: orgId(), entityType: 'list_layout', entityId: LIST_ENTITY, actorId, action: 'reset', changes: { [list]: { from: removed[0].columns, to: null } } });
    }
  }
}
