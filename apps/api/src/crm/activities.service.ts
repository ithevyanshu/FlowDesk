import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { activities, auditLog, companies, contacts, deals, users } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { inOrg, orgId, withOrg } from '../tenancy/tenant.js';
import { hasRole, type User } from '../users/user.js';
import type { ActivityOwnersQuery, AskDto, CreateActivityDto, ListActivitiesQuery, UpdateActivityDto } from './activities.schemas.js';
import { CustomersService } from './customers.service.js';
import { dayIn, daysBefore, hourIn } from './days.js';
import { DealsService } from './deals.service.js';

type Edits = Record<string, { from: unknown; to: unknown }>;
/** The record an activity is on, as far as who may see it goes. */
interface About {
  deal: { id: string; ownerId: string | null; companyId: string } | null;
  companyId: string | null;
  contactId: string | null;
}
type Person = Pick<User, 'id' | 'orgId' | 'roles'>;

interface Row {
  activity: typeof activities.$inferSelect;
  deal: { id: string; number: string; title: string; ownerId: string | null; companyId: string } | null;
  company: { id: string; number: string; name: string } | null;
  contact: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  author: { id: string; name: string };
}

/** Reminders go out from this hour on, so nobody is emailed at midnight. */
const REMIND_FROM = 8;
/** How many unanswered requests one customer can have. */
const MOST_ASKED = 20;

const owner = alias(users, 'activity_owner');
const author = alias(users, 'activity_author');
/** The company it concerns: its own, or its deal's. */
const at = alias(companies, 'activity_company');

const COLUMNS = {
  activity: activities,
  deal: { id: deals.id, number: deals.number, title: deals.title, ownerId: deals.ownerId, companyId: deals.companyId },
  company: { id: at.id, number: at.number, name: at.name },
  contact: { id: contacts.id, name: contacts.name },
  owner: { id: owner.id, name: owner.name },
  author: { id: author.id, name: author.name },
};

/** Calls, meetings, emails, notes and tasks on companies, contacts and deals. */
@Injectable()
export class ActivitiesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly customers: CustomersService,
    private readonly deals: DealsService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(user: User, input: CreateActivityDto) {
    const { deal: dealRef, company, contactId, ownerId, notes = '', shared = false, customerNote = '', dueDate = null, doneOn = null, kind, title } = input;
    const about = await this.about(user, { deal: dealRef, company, contactId });
    if (!this.works(user, about)) throw new ForbiddenException('You can’t add to this record');
    this.notAhead(doneOn);
    const holder = ownerId === undefined ? user : await this.newOwner(ownerId, about);
    const id = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(activities)
        .values({
          orgId: orgId(),
          kind,
          title,
          notes,
          shared,
          customerNote,
          dueDate,
          doneOn,
          dealId: about.deal?.id ?? null,
          companyId: about.companyId,
          contactId: about.contactId,
          ownerId: holder?.id ?? null,
          remindedAt: this.knows(user, holder?.id ?? null, dueDate),
          createdById: user.id,
        })
        .returning({ id: activities.id });
      await this.audit(tx, row.id, user.id, 'created', { kind: { from: null, to: kind } });
      return row.id;
    });
    return this.show(user, id);
  }

  /**
   * What a customer asks for in the CRM portal: something for whoever looks after their company to do
   * today, so it's in their follow-ups and their reminder email. With nobody to look after them it's
   * nobody's, and waits in the list of what customers asked.
   */
  async ask(user: User, from: { contactId: string; companyId: string | null; ownerId: string | null }, { about, title, message }: AskDto) {
    const place: About = { deal: null, companyId: from.companyId, contactId: from.contactId };
    const [holder] = from.ownerId
      ? await this.db.select({ id: users.id, orgId: users.orgId, roles: users.roles }).from(users).where(and(eq(users.id, from.ownerId), inOrg(users.orgId), eq(users.active, true)))
      : [];
    await this.db.transaction(async (tx) => {
      // One at a time for each contact, or two at once could both be the last one allowed.
      await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, from.contactId)).for('update');
      const [{ open }] = await tx.select({ open: count() }).from(activities).where(and(eq(activities.contactId, from.contactId), isNotNull(activities.asked), isNull(activities.doneOn)));
      if (open >= MOST_ASKED) throw new ConflictException('You have a lot of requests waiting already. Give us time to answer those first');
      const [row] = await tx
        .insert(activities)
        .values({ orgId: orgId(), kind: about === 'meeting' ? 'meeting' : about === 'sales' ? 'call' : 'task', title, notes: message, asked: about, shared: true, dueDate: dayIn(new Date()), companyId: from.companyId, contactId: from.contactId, ownerId: holder && this.sees(holder, place) ? holder.id : null, createdById: user.id })
        .returning({ id: activities.id });
      await this.audit(tx, row.id, user.id, 'created', { asked: { from: null, to: about } });
    });
  }

  /** What's still to do comes first, soonest first; then what was done, latest first. */
  async findAll(user: User, query: ListActivitiesQuery) {
    const filters: (SQL | undefined)[] = [inOrg(activities.orgId), this.visible(user)];
    if (query.deal) filters.push(eq(activities.dealId, (await this.deals.row(user, query.deal)).id));
    if (query.company) {
      const { id } = await this.customers.company(user, query.company);
      filters.push(or(eq(activities.companyId, id), eq(deals.companyId, id)));
    }
    if (query.contact) {
      if (!this.customers.sees(user).contact) throw new ForbiddenException('You can’t see contacts');
      filters.push(eq(activities.contactId, query.contact));
    }
    if (query.owner) filters.push(eq(activities.ownerId, query.owner === 'me' ? user.id : query.owner));
    if (query.state) filters.push(query.state === 'open' ? isNull(activities.doneOn) : isNotNull(activities.doneOn));
    if (query.overdue) filters.push(isNull(activities.doneOn), lt(activities.dueDate, dayIn(new Date())));
    if (query.asked) filters.push(isNotNull(activities.asked));
    const where = and(...filters);
    const [rows, [{ total }]] = await Promise.all([
      this.joined()
        .where(where)
        .orderBy(
          sql`${activities.doneOn} is not null`,
          sql`case when ${activities.doneOn} is null then ${activities.dueDate} end asc nulls last`,
          sql`${activities.doneOn} desc`,
          sql`${activities.createdAt} desc`,
          asc(activities.id),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(activities).leftJoin(deals, eq(deals.id, activities.dealId)).where(where),
    ]);
    return { items: rows.map((r) => this.shape(user, r)), total, page: query.page, pageSize: query.pageSize };
  }

  async update(user: User, id: string, input: UpdateActivityDto) {
    const before = await this.row(user, id);
    if (!this.changes(user, before)) throw new ForbiddenException('Only its owner, whoever added it or a manager can change this');
    const { activity } = before;
    const set: Partial<typeof activities.$inferInsert> = {};
    // Which fields changed, but not what was written: erasing a contact then leaves nothing here.
    const edits: Edits = {};
    for (const key of ['kind', 'title', 'notes', 'shared', 'customerNote', 'dueDate', 'doneOn'] as const) {
      const value = input[key];
      if (value === undefined || value === activity[key]) continue;
      set[key] = value as never;
      edits[key] = key === 'title' || key === 'notes' || key === 'customerNote' ? { from: null, to: null } : { from: activity[key], to: value };
    }
    if (activity.asked && set.shared === false) throw new BadRequestException('The customer asked for this themselves, so they go on seeing it');
    if (set.doneOn) this.notAhead(set.doneOn);
    if (input.contactId !== undefined && input.contactId !== activity.contactId) {
      if (!input.contactId && !activity.dealId && !activity.companyId) throw new BadRequestException('It has to be about somebody: this contact is all it’s on');
      const { contactId } = await this.about(user, { deal: activity.dealId ?? undefined, company: activity.companyId ?? undefined, contactId: input.contactId });
      set.contactId = contactId;
      edits.contact = { from: activity.contactId, to: contactId };
    }
    if (input.ownerId !== undefined && input.ownerId !== activity.ownerId) {
      const holder = await this.newOwner(input.ownerId, this.aboutOf(before));
      set.ownerId = holder?.id ?? null;
      edits.owner = { from: before.owner?.name ?? null, to: holder?.name ?? null };
    }
    if (!Object.keys(set).length) return this.shape(user, before);
    // Another day, another owner or another go: whoever has it hears of it again.
    if (set.dueDate !== undefined || set.ownerId !== undefined || set.doneOn === null) {
      const next = { ...activity, ...set };
      set.remindedAt = this.knows(user, next.ownerId, next.dueDate);
    }
    await this.db.transaction(async (tx) => {
      await tx.update(activities).set(set).where(eq(activities.id, id));
      await this.audit(tx, id, user.id, 'updated', edits);
    });
    return this.show(user, id);
  }

  async remove(user: User, id: string) {
    const row = await this.row(user, id);
    if (!this.changes(user, row)) throw new ForbiddenException('Only its owner, whoever added it or a manager can delete this');
    await this.db.transaction(async (tx) => {
      await tx.delete(activities).where(eq(activities.id, id));
      await this.audit(tx, id, user.id, 'deleted', { kind: { from: row.activity.kind, to: null } });
    });
  }

  /** Who can be given an activity on this record: everyone who can see it. */
  async owners(user: User, query: ActivityOwnersQuery) {
    const about = await this.about(user, { deal: query.deal, company: query.company, contactId: query.contact });
    const people = await this.db
      .select({ id: users.id, name: users.name, email: users.email, roles: users.roles, orgId: users.orgId })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true)))
      .orderBy(asc(users.name));
    return people.filter((p) => this.sees(p, about)).map(({ id, name, email }) => ({ id, name, email }));
  }

  /**
   * Emails everyone what they have to do that's due today or earlier, once for each: one email a
   * person, whatever there is. What someone can no longer see is left out, until they can again.
   */
  async remind(now = new Date()) {
    if (hourIn(now) < REMIND_FROM) return { people: 0, activities: 0 };
    const due = await this.db
      .select({ id: activities.id, companyId: activities.companyId, contactId: activities.contactId, deal: COLUMNS.deal, person: { id: users.id, orgId: users.orgId, roles: users.roles } })
      .from(activities)
      .innerJoin(users, and(eq(users.id, activities.ownerId), eq(users.active, true)))
      .leftJoin(deals, eq(deals.id, activities.dealId))
      .where(and(isNull(activities.doneOn), isNull(activities.remindedAt), lte(activities.dueDate, dayIn(now))));
    const theirs = new Map<string, { person: Person; ids: string[] }>();
    for (const { id, person, ...about } of due) {
      if (!this.sees(person, about)) continue;
      const mine = theirs.get(person.id) ?? { person, ids: [] };
      mine.ids.push(id);
      theirs.set(person.id, mine);
    }
    const sent = { people: 0, activities: 0 };
    for (const { person, ids } of theirs.values())
      await withOrg(person.orgId, () =>
        this.db.transaction(async (tx) => {
          const claimed = await tx
            .update(activities)
            .set({ remindedAt: now })
            .where(and(inArray(activities.id, ids), eq(activities.ownerId, person.id), isNull(activities.doneOn), isNull(activities.remindedAt)))
            .returning({ id: activities.id });
          if (!claimed.length) return;
          await this.notifications.notify(tx, { type: 'follow_ups_due', ownerId: person.id, activityIds: claimed.map((c) => c.id) });
          sent.people += 1;
          sent.activities += claimed.length;
        }),
      );
    return sent;
  }

  // ---------------------------------------------------------------- who may see and change what

  private sees(person: Person, about: About) {
    const user = person as User;
    if (about.deal) return this.access.canDeal(user, 'read', about.deal);
    return this.access.can(user, about.companyId ? 'companies' : 'contacts', 'read');
  }

  /** `sees`, as a filter for a query on activities joined with their deals. */
  private visible(user: User) {
    const scope = this.access.dealScope(user, 'read');
    const { company, contact } = this.customers.sees(user);
    return or(
      scope === 'all' ? isNotNull(activities.dealId) : scope === 'own' ? eq(deals.ownerId, user.id) : sql`false`,
      company ? isNotNull(activities.companyId) : undefined,
      contact ? and(isNull(activities.dealId), isNull(activities.companyId)) : undefined,
    );
  }

  /** Whether they may change the record itself: then they may add to it. */
  private works(user: User, about: About) {
    if (about.deal) return this.access.canDeal(user, 'write', about.deal);
    return this.access.can(user, about.companyId ? 'companies' : 'contacts', 'write');
  }

  private changes(user: User, row: Row) {
    const theirs = row.activity.ownerId === user.id || row.activity.createdById === user.id || hasRole(user, 'manager', 'admin', 'sales_manager');
    return theirs && this.works(user, this.aboutOf(row));
  }

  private aboutOf = (row: Row): About => ({ deal: row.deal, companyId: row.activity.companyId, contactId: row.activity.contactId });

  // ---------------------------------------------------------------- pieces

  /** The record someone names, which they have to be able to see. */
  private async about(user: User, given: { deal?: string; company?: string; contactId?: string | null }): Promise<About> {
    if (given.deal) {
      const deal = await this.deals.row(user, given.deal);
      const chosen = given.contactId ? await this.customers.chosen(user, { contactId: given.contactId }, { companyId: deal.companyId, contactId: null }) : {};
      if (chosen.companyId) throw new BadRequestException('That contact works somewhere else');
      return { deal, companyId: null, contactId: chosen.contactId ?? null };
    }
    const { companyId = null, contactId = null } = await this.customers.chosen(user, { company: given.company, contactId: given.contactId ?? undefined }, { companyId: null, contactId: null });
    if (!companyId && !contactId) throw new BadRequestException('Say which company, contact or deal it’s about');
    return { deal: null, companyId, contactId };
  }

  private async newOwner(id: string | null, about: About) {
    if (!id) return null;
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, id), inOrg(users.orgId)), columns: { id: true, name: true, active: true, roles: true, orgId: true } });
    if (!person?.active) throw new BadRequestException('The owner must be an active person');
    if (!this.sees(person, about)) throw new BadRequestException(`${person.name} can’t see this record`);
    return person;
  }

  /** Nobody needs an email about what they just set themselves for today. */
  private knows(user: User, holder: string | null, dueDate: string | null) {
    return holder === user.id && dueDate && dueDate <= dayIn(new Date()) ? new Date() : null;
  }

  private notAhead(doneOn: string | null) {
    // A day of grace: it may be tomorrow already where they are.
    if (doneOn && doneOn > daysBefore(dayIn(new Date()), -1)) throw new BadRequestException('It can’t have been done on a day still to come');
  }

  private joined() {
    return this.db
      .select(COLUMNS)
      .from(activities)
      .leftJoin(deals, eq(deals.id, activities.dealId))
      .leftJoin(at, eq(at.id, sql`coalesce(${activities.companyId}, ${deals.companyId})`))
      .leftJoin(contacts, eq(contacts.id, activities.contactId))
      .leftJoin(owner, eq(owner.id, activities.ownerId))
      .innerJoin(author, eq(author.id, activities.createdById))
      .$dynamic();
  }

  /** One this person may see; 404 for the others too, so nobody learns they exist. */
  private async row(user: User, id: string): Promise<Row> {
    const [row] = await this.joined().where(and(inOrg(activities.orgId), eq(activities.id, id), this.visible(user)));
    if (!row) throw new NotFoundException('No such activity');
    return row;
  }

  private async show(user: User, id: string) {
    return this.shape(user, await this.row(user, id));
  }

  private shape(user: User, row: Row) {
    const { orgId: _o, dealId: _d, companyId: _c, contactId: _t, ownerId: _w, createdById: _b, remindedAt: _r, ...fields } = row.activity;
    const sees = this.customers.sees(user);
    return {
      ...fields,
      deal: row.deal && { id: row.deal.id, number: row.deal.number, title: row.deal.title },
      company: sees.company ? row.company : null,
      contact: sees.contact ? row.contact : null,
      owner: row.owner,
      author: row.author,
      canEdit: this.changes(user, row),
    };
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'activity', entityId, actorId, action, changes });
  }
}
