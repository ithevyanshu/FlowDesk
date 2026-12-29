import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { activities, companies, contacts, deals, users } from '../database/schema.js';
import { inOrg } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import type { AskDto } from './activities.schemas.js';
import { ActivitiesService } from './activities.service.js';

/**
 * What a customer sees of the CRM: their own details, their company's, what the workspace shared with
 * them and what they asked. Every field is named here, so a new one stays internal: no notes, status,
 * owner of anything, or that there are deals at all.
 */
@Injectable()
export class CrmPortalService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly activitiesService: ActivitiesService,
  ) {}

  async home(user: User) {
    const me = await this.contact(user);
    const [[company], colleagues, shared, asked] = await Promise.all([
      me.companyId
        ? this.db
            .select({ name: companies.name, website: companies.website, address: companies.address, manager: users.name })
            .from(companies)
            .leftJoin(users, and(eq(users.id, companies.ownerId), eq(users.active, true)))
            .where(and(eq(companies.id, me.companyId), inOrg(companies.orgId)))
        : [],
      me.companyId
        ? this.db
            .select({ name: contacts.name, jobTitle: contacts.jobTitle })
            .from(contacts)
            // Only who has the portal too: the others never knew they're on file.
            .innerJoin(users, and(eq(users.id, contacts.userId), isNotNull(users.passwordHash), sql`'customer' = any(${users.roles})`))
            .where(and(eq(contacts.companyId, me.companyId), inOrg(contacts.orgId), eq(contacts.active, true), ne(contacts.id, me.id)))
            .orderBy(asc(contacts.name))
            .limit(200)
        : [],
      this.shared(me),
      this.db
        .select({ id: activities.id, about: activities.asked, title: activities.title, answer: activities.customerNote, doneOn: activities.doneOn, askedAt: activities.createdAt })
        .from(activities)
        .where(and(inOrg(activities.orgId), isNotNull(activities.asked), eq(activities.contactId, me.id)))
        .orderBy(desc(activities.createdAt))
        .limit(50),
    ]);
    return {
      me: { name: me.name, email: me.email, phone: me.phone, jobTitle: me.jobTitle },
      company: company ?? null,
      colleagues,
      shared,
      asked,
    };
  }

  async ask(user: User, input: AskDto) {
    const me = await this.contact(user);
    const [company] = me.companyId ? await this.db.select({ ownerId: companies.ownerId }).from(companies).where(and(eq(companies.id, me.companyId), inOrg(companies.orgId))) : [];
    await this.activitiesService.ask(user, { contactId: me.id, companyId: me.companyId, ownerId: company?.ownerId ?? null }, input);
    return this.home(user);
  }

  /** With them by name, or with their company and nobody in particular. Still to come first, then the latest. */
  private shared(me: { id: string; companyId: string | null }) {
    const at = sql`coalesce(${activities.companyId}, ${deals.companyId})`;
    const company = me.companyId ? eq(at, me.companyId) : sql`false`;
    return this.db
      .select({ id: activities.id, kind: activities.kind, title: activities.title, note: activities.customerNote, dueDate: activities.dueDate, doneOn: activities.doneOn })
      .from(activities)
      .leftJoin(deals, eq(deals.id, activities.dealId))
      .where(
        and(
          inOrg(activities.orgId),
          eq(activities.shared, true),
          isNull(activities.asked),
          // Someone who changed companies leaves what was between us and the old one behind.
          or(and(eq(activities.contactId, me.id), or(sql`${at} is null`, company)), and(isNull(activities.contactId), company)),
        ),
      )
      .orderBy(sql`${activities.doneOn} is not null`, sql`case when ${activities.doneOn} is null then ${activities.dueDate} end asc nulls last`, desc(activities.doneOn), asc(activities.id))
      .limit(50);
  }

  private async contact(user: User) {
    const [row] = await this.db
      .select({ id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phone, jobTitle: contacts.jobTitle, companyId: contacts.companyId })
      .from(contacts)
      .where(and(eq(contacts.userId, user.id), inOrg(contacts.orgId), eq(contacts.active, true)));
    if (!row) throw new ForbiddenException('Your account isn’t linked to a customer any more');
    return row;
  }
}
