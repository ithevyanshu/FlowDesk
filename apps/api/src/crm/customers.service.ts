import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, arrayContains, eq, inArray, isNull, or } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { companies, contacts } from '../database/schema.js';
import { inOrg } from '../tenancy/tenant.js';
import { normalizeEmail } from '../users/normalize-email.js';
import type { User } from '../users/user.js';
import { workDomain } from './domains.js';

export interface CompanyMention {
  id: string;
  number: string;
  name: string;
}
export interface ContactMention {
  id: string;
  name: string;
}
export interface Customer {
  company: CompanyMention | null;
  contact: ContactMention | null;
}

const COMPANY = { id: companies.id, number: companies.number, name: companies.name };
const CONTACT = { id: contacts.id, name: contacts.name, companyId: contacts.companyId };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which customer a ticket or asset is for. Apart from the CRM's own services, so tickets can use it without depending on them. */
@Injectable()
export class CustomersService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  /** Which halves of a customer this person may be told of. Neither, with the CRM off. */
  sees(user: User) {
    return { company: this.access.can(user, 'companies', 'read'), contact: this.access.can(user, 'contacts', 'read') };
  }

  /** The company someone names on another record: 400 when there's none, 403 when they may not see companies. */
  async company(user: User, ref: string): Promise<CompanyMention> {
    if (!this.sees(user).company) throw new ForbiddenException('You can’t see companies');
    const [row] = await this.db
      .select(COMPANY)
      .from(companies)
      .where(and(inOrg(companies.orgId), UUID.test(ref) ? eq(companies.id, ref) : eq(companies.number, ref.toUpperCase())));
    if (!row) throw new BadRequestException(`No company ${ref}`);
    return row;
  }

  /** Several by id, in name order: those of an SLA definition. */
  async named(ids: string[]): Promise<CompanyMention[]> {
    if (!ids.length) return [];
    return this.db
      .select(COMPANY)
      .from(companies)
      .where(and(inOrg(companies.orgId), inArray(companies.id, ids)))
      .orderBy(companies.name);
  }

  /** What contacts are called now: a ticket's history keeps their ids, so erasing one leaves no name behind. */
  async contactNames(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db
      .select({ id: contacts.id, name: contacts.name })
      .from(contacts)
      .where(and(inOrg(contacts.orgId), inArray(contacts.id, ids)));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /**
   * The customer someone chose, over what a record has now. Leave out what they didn't touch: a
   * contact brings their company along, and a company lets go of a contact who works elsewhere.
   */
  async chosen(user: User, input: { company?: string | null; contactId?: string | null }, now: { companyId: string | null; contactId: string | null }) {
    const sees = this.sees(user);
    if ((input.company !== undefined && !sees.company) || (input.contactId !== undefined && !sees.contact)) throw new ForbiddenException('You can’t set the customer');
    const set: { companyId?: string | null; contactId?: string | null } = {};
    const company = input.company ? await this.company(user, input.company) : null;
    if (input.company !== undefined && (company?.id ?? null) !== now.companyId) set.companyId = company?.id ?? null;
    if (input.contactId !== undefined && input.contactId !== now.contactId) set.contactId = input.contactId;

    const contactId = set.contactId === undefined ? now.contactId : set.contactId;
    if (contactId && Object.keys(set).length) {
      const [contact] = await this.db
        .select({ ...CONTACT, erasedAt: contacts.erasedAt })
        .from(contacts)
        .where(and(inOrg(contacts.orgId), eq(contacts.id, contactId)));
      if (set.contactId && (!contact || contact.erasedAt)) throw new BadRequestException('No such contact');
      if (contact?.companyId) {
        if (set.contactId && set.companyId === undefined) {
          if (contact.companyId !== now.companyId) set.companyId = contact.companyId;
        } else if (set.companyId !== undefined && set.companyId !== contact.companyId) {
          if (set.contactId && set.companyId) throw new BadRequestException(`${contact.name} isn’t at ${company!.name}`);
          if (set.contactId) set.companyId = contact.companyId;
          else set.contactId = null;
        }
      }
    }
    return set;
  }

  /**
   * The customer behind an account, worked out from who they are: the contact linked to it or with
   * its email, then the company with that email's domain. Only when exactly one fits, since a wrong
   * customer is worse than none.
   */
  async of(person: { id: string; email: string }): Promise<Customer> {
    const none = { company: null, contact: null };
    if (!this.access.inUse('companies')) return none;
    const email = normalizeEmail(person.email);
    const people = await this.db
      .select({ ...CONTACT, userId: contacts.userId })
      .from(contacts)
      .where(and(inOrg(contacts.orgId), eq(contacts.active, true), isNull(contacts.erasedAt), or(eq(contacts.userId, person.id), eq(contacts.email, email))));
    const linked = people.filter((p) => p.userId === person.id);
    const found = linked.length ? linked : people;
    const contact = found.length === 1 ? { id: found[0].id, name: found[0].name } : null;
    const ids = [...new Set(found.flatMap((p) => p.companyId ?? []))];
    if (ids.length > 1) return none;
    if (ids.length) return { contact, company: (await this.named(ids))[0] ?? null };
    const domain = workDomain(email);
    const at = domain
      ? await this.db
          .select(COMPANY)
          .from(companies)
          .where(and(inOrg(companies.orgId), arrayContains(companies.domains, [domain])))
          .limit(2)
      : [];
    return { contact, company: at.length === 1 ? at[0] : null };
  }
}
