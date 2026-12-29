import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { auditLog, deals, dealStages, organisations, type DealStageKind } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { DealPolicy } from './crm.policies.js';
import type { CreateStageDto, UpdateStageDto } from './deals.schemas.js';

export type Stage = Pick<typeof dealStages.$inferSelect, 'id' | 'name' | 'position' | 'probability' | 'kind'>;

/** The chance of winning isn't a guess once a deal has ended. */
const chance = (kind: DealStageKind, given: number) => (kind === 'won' ? 100 : kind === 'lost' ? 0 : given);

/** The pipeline: the stages deals go through, in order. Admins set it up. */
@Injectable()
export class DealStagesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
  ) {}

  /** In order. Deals and exports use it without asking who's there. */
  list(): Promise<Stage[]> {
    return this.db
      .select({ id: dealStages.id, name: dealStages.name, position: dealStages.position, probability: dealStages.probability, kind: dealStages.kind })
      .from(dealStages)
      .where(inOrg(dealStages.orgId))
      .orderBy(asc(dealStages.position), asc(dealStages.id));
  }

  async currency() {
    const [org] = await this.db.select({ currency: organisations.currency }).from(organisations).where(eq(organisations.id, orgId()));
    return org.currency;
  }

  /** The stages and the currency, for everyone who works deals; with how many deals are in each for those who set them up. */
  async findAll(user: User) {
    await this.authorizationService.authorize(DealPolicy, 'read', user);
    const admin = await this.authorizationService.can(DealPolicy, 'setUp', user);
    const [stages, currency, counts] = await Promise.all([
      this.list(),
      this.currency(),
      admin ? this.db.select({ id: deals.stageId, n: count() }).from(deals).where(inOrg(deals.orgId)).groupBy(deals.stageId) : [],
    ]);
    return { currency, stages: stages.map((s) => ({ ...s, ...(admin && { deals: counts.find((c) => c.id === s.id)?.n ?? 0 }) })) };
  }

  /** A new open stage goes after the other open ones, before how deals end. */
  async create(user: User, input: CreateStageDto) {
    await this.authorizationService.authorize(DealPolicy, 'setUp', user);
    await this.checkName(input.name);
    const stages = await this.list();
    const at = input.kind === 'open' ? stages.findLastIndex((s) => s.kind === 'open') + 1 : stages.length;
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(dealStages)
        .values({ orgId: orgId(), name: input.name, kind: input.kind, probability: chance(input.kind, input.probability), position: 0 })
        .returning({ id: dealStages.id });
      await this.place(tx, stages.toSpliced(at, 0, row as Stage));
      await this.audit(tx, row.id, user.id, 'created', { name: { from: null, to: input.name } });
    });
    return this.findAll(user);
  }

  async update(user: User, id: string, input: UpdateStageDto) {
    await this.authorizationService.authorize(DealPolicy, 'setUp', user);
    const row = await this.row(id);
    if (input.name) await this.checkName(input.name, id);
    const set = { name: input.name ?? row.name, probability: chance(row.kind, input.probability ?? row.probability) };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of ['name', 'probability'] as const) if (set[key] !== row[key]) changes[key] = { from: row[key], to: set[key] };
    if (Object.keys(changes).length)
      await this.db.transaction(async (tx) => {
        await tx.update(dealStages).set(set).where(eq(dealStages.id, id));
        await this.audit(tx, id, user.id, 'updated', changes);
      });
    return this.findAll(user);
  }

  async reorder(user: User, ids: string[]) {
    await this.authorizationService.authorize(DealPolicy, 'setUp', user);
    const stages = await this.list();
    if (ids.length !== stages.length || new Set(ids).size !== ids.length || !stages.every((s) => ids.includes(s.id))) throw new BadRequestException('Send every stage once, in the order you want');
    if (ids.some((id, i) => id !== stages[i].id))
      await this.db.transaction(async (tx) => {
        const next = ids.map((id) => stages.find((s) => s.id === id)!);
        await this.place(tx, next);
        await this.audit(tx, ids[0], user.id, 'reordered', { order: { from: stages.map((s) => s.name), to: next.map((s) => s.name) } });
      });
    return this.findAll(user);
  }

  /** Only a stage no deal is in, and never the last of its kind: deals have to start somewhere and end somehow. */
  async remove(user: User, id: string) {
    await this.authorizationService.authorize(DealPolicy, 'setUp', user);
    const row = await this.row(id);
    const [[{ n }], [{ others }]] = await Promise.all([
      this.db.select({ n: count() }).from(deals).where(eq(deals.stageId, id)),
      this.db
        .select({ others: count() })
        .from(dealStages)
        .where(and(inOrg(dealStages.orgId), eq(dealStages.kind, row.kind), ne(dealStages.id, id))),
    ]);
    if (n) throw new ConflictException(`${n === 1 ? '1 deal is' : `${n} deals are`} in ${row.name}: move ${n === 1 ? 'it' : 'them'} to another stage first`);
    if (!others) throw new ConflictException(`${row.name} is the only ${row.kind} stage, and there has to be one`);
    await this.db.transaction(async (tx) => {
      await tx.delete(dealStages).where(eq(dealStages.id, id));
      await this.audit(tx, id, user.id, 'deleted', { name: { from: row.name, to: null } });
    });
    return this.findAll(user);
  }

  private async place(tx: Pick<Db, 'update'>, stages: Pick<Stage, 'id'>[]) {
    for (const [i, s] of stages.entries()) await tx.update(dealStages).set({ position: i + 1 }).where(eq(dealStages.id, s.id));
  }

  private async checkName(name: string, not?: string) {
    const [same] = await this.db
      .select({ id: dealStages.id })
      .from(dealStages)
      .where(and(inOrg(dealStages.orgId), sql`lower(${dealStages.name}) = lower(${name})`, not ? ne(dealStages.id, not) : undefined));
    if (same) throw new ConflictException(`There’s a stage called ${name} already`);
  }

  private async row(id: string) {
    const row = await this.db.query.dealStages.findFirst({ where: and(inOrg(dealStages.orgId), eq(dealStages.id, id)) });
    if (!row) throw new NotFoundException('No such stage');
    return row;
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'deal_stage', entityId, actorId, action, changes });
  }
}
