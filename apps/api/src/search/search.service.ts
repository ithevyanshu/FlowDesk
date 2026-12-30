import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import {
  aclRules,
  agentSessions,
  aiAgents,
  catalogItems,
  categories,
  configSets,
  groups,
  kbArticles,
  slaPolicies,
  tableFields,
  tickets,
  ticketSlas,
  topics,
  users,
  type SalesDocumentKind,
} from '../database/schema.js';
import { AccessService } from '../access/access.service.js';
import { KbService } from '../kb/kb.service.js';
import { ASSET_TAG } from '../assets/assets.schemas.js';
import { AssetsService } from '../assets/assets.service.js';
import { CompaniesService } from '../crm/companies.service.js';
import { ContactsService } from '../crm/contacts.service.js';
import { DEAL_NUMBER } from '../crm/deals.schemas.js';
import { INVOICE_NUMBER, QUOTE_NUMBER } from '../billing/billing.schemas.js';
import { SalesDocumentsService } from '../billing/sales-documents.service.js';
import { DealsService } from '../crm/deals.service.js';
import { COMPANY_NUMBER } from '../crm/crm.schemas.js';
import { ChangesService } from '../changes/changes.service.js';
import { ProblemsService } from '../problems/problems.service.js';
import { SubtasksService } from '../subtasks/subtasks.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { inOrg } from '../tenancy/tenant.js';
import { hasRole, usesDesk, type User } from '../users/user.js';
import { STATUS_LABEL } from './labels.js';

/** A record a search found: what it is, what it's called, and the page that opens it. */
export interface SearchHit {
  table: string;
  id: string;
  title: string;
  /** Its number, where it has one. */
  number?: string;
  detail?: string;
  url: string;
}

export interface SearchGroup {
  type: 'tickets' | 'subtasks' | 'problems' | 'changes' | 'assets' | 'companies' | 'contacts' | 'deals' | 'quotes' | 'invoices' | 'articles' | 'people';
  label: string;
  items: SearchHit[];
  /** How many there are in all, where the list can tell. */
  total?: number;
  /** The list that shows every match. */
  more?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TICKET_NUMBER = /^(INC|REQ)\d{7,}$/i;
const SUBTASK_NUMBER = /^TASK\d{7,}$/i;
const PROBLEM_NUMBER = /^PRB\d{7,}$/i;
const CHANGE_NUMBER = /^CHG\d{7,}$/i;
const assetHit = (a: { id: string; tag: string; name: string }) => ({ table: 'assets', id: a.id, number: a.tag, title: a.name, url: `/assets/${a.tag}` });
const companyHit = (c: { id: string; number: string; name: string }) => ({ table: 'companies', id: c.id, number: c.number, title: c.name, url: `/crm/companies/${c.number}` });
const contactHit = (c: { id: string; name: string; company: { name: string } | null }) => ({ table: 'contacts', id: c.id, title: c.name, detail: c.company?.name, url: `/crm/contacts/${c.id}` });
const documentHit = (kind: SalesDocumentKind, d: { id: string; number: string | null; title: string; status: string }): SearchHit => ({ table: `${kind}s`, id: d.id, number: d.number ?? undefined, title: d.title, detail: d.status, url: `/crm/${kind}s/${d.number ?? d.id}` });
const dealHit = (d: { id: string; number: string; title: string; stage: { name: string } }) => ({ table: 'deals', id: d.id, number: d.number, title: d.title, detail: d.stage.name, url: `/crm/deals/${d.number}` });
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const isSysId = (text: string) => UUID.test(text.trim());

/** Turns "not yours to see" into "nothing found", so a search never errors on access. */
async function quietly<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

/**
 * Global search and Sys ID lookups. Every record has a Sys ID: its uuid `id`. Each table is
 * searched through the same services and access rules as its own list, so a search shows only
 * what the person could find by opening that list.
 */
@Injectable()
export class SearchService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly tickets: TicketsService,
    private readonly subtasks: SubtasksService,
    private readonly problems: ProblemsService,
    private readonly changes: ChangesService,
    private readonly assets: AssetsService,
    private readonly companies: CompaniesService,
    private readonly contacts: ContactsService,
    private readonly deals: DealsService,
    private readonly documents: SalesDocumentsService,
    private readonly kb: KbService,
  ) {}

  /** The record with this Sys ID, if this person may open it; 404 otherwise, whatever the reason. */
  async lookup(user: User, sysId: string): Promise<SearchHit> {
    const id = sysId.trim().toLowerCase();
    if (!UUID.test(id)) throw new NotFoundException('No record has that Sys ID');
    for (const find of this.finders(user)) {
      const hit = await quietly(() => find(id));
      if (hit) return hit;
    }
    throw new NotFoundException('No record you can open has that Sys ID');
  }

  /** Each table a Sys ID can belong to, with whether this person may open its record. */
  private finders(user: User): ((id: string) => Promise<SearchHit | null>)[] {
    const admin = hasRole(user, 'admin');
    /** A record of a table whose rows belong to the workspace, when `allowed`. */
    const simple =
      (table: PgTable & { id: PgColumn; orgId: PgColumn }, name: string, allowed: boolean, describe: (row: Record<string, unknown>) => Omit<SearchHit, 'table' | 'id'>) =>
      async (id: string) => {
        if (!allowed) return null;
        const [row] = await this.db
          .select()
          .from(table)
          .where(and(eq(table.id, id), inOrg(table.orgId)));
        return row ? { table: name, id, ...describe(row as Record<string, unknown>) } : null;
      };
    return [
      async (id) => {
        const t = await this.tickets.findOne(user, id);
        return { table: 'tickets', id, number: t.number, title: t.title, detail: STATUS_LABEL[t.status], url: `/tickets/${t.number}` };
      },
      async (id) => {
        if (!this.access.can(user, 'subtasks', 'read')) return null;
        const s = await this.subtasks.findOne(user, id);
        return { table: 'subtasks', id, number: s.number, title: s.title, url: `/subtasks/${s.number}` };
      },
      async (id) => {
        const p = await this.problems.findOne(user, id);
        return { table: 'problems', id, number: p.number, title: p.title, url: `/problems/${p.number}` };
      },
      async (id) => {
        const c = await this.changes.findOne(user, id);
        return { table: 'changes', id, number: c.number, title: c.title, url: `/changes/${c.number}` };
      },
      async (id) => assetHit(await this.assets.findOne(user, id)),
      async (id) => companyHit(await this.companies.findOne(user, id)),
      async (id) => contactHit(await this.contacts.findOne(user, id)),
      async (id) => dealHit(await this.deals.findOne(user, id)),
      async (id) => documentHit('quote', await this.documents.findOne(user, 'quote', id)),
      async (id) => documentHit('invoice', await this.documents.findOne(user, 'invoice', id)),
      async (id) => {
        const [row] = await this.db
          .select({ slug: kbArticles.slug })
          .from(kbArticles)
          .where(and(eq(kbArticles.id, id), inOrg(kbArticles.orgId)));
        if (!row) return null;
        const a = await this.kb.get(user, row.slug);
        return { table: 'kb_articles', id, title: a.title, url: `/kb/${a.slug}` };
      },
      simple(users, 'users', this.access.can(user, 'users', 'read'), (r) => ({ title: String(r.name), detail: String(r.email), url: `/users/${String(r.id)}` })),
      simple(groups, 'groups', this.access.can(user, 'groups', 'read'), (r) => ({ title: String(r.name), url: `/groups/${String(r.id)}` })),
      simple(categories, 'categories', usesDesk(user) || this.access.can(user, 'categories', 'write'), (r) => ({
        title: String(r.name),
        url: `/categories/${String(r.id)}`,
      })),
      simple(catalogItems, 'catalog_items', this.access.can(user, 'catalog', 'write'), (r) => ({ title: String(r.name), url: `/catalog/${String(r.id)}` })),
      simple(slaPolicies, 'sla_policies', this.access.can(user, 'slas', 'read'), (r) => ({ title: String(r.name) || `${String(r.priority)} SLA`, url: `/slas/${String(r.id)}` })),
      async (id) => {
        if (!this.access.can(user, 'slas', 'read')) return null;
        const [row] = await this.db
          .select({ ticketId: ticketSlas.ticketId, kind: ticketSlas.kind })
          .from(ticketSlas)
          .innerJoin(tickets, eq(tickets.id, ticketSlas.ticketId))
          .where(and(eq(ticketSlas.id, id), inOrg(tickets.orgId)));
        if (!row) return null;
        const t = await this.tickets.findOne(user, row.ticketId);
        return { table: 'ticket_slas', id, number: t.number, title: `${row.kind === 'response' ? 'Response' : 'Resolution'} SLA of ${t.number}`, url: `/tickets/${t.number}` };
      },
      simple(aclRules, 'acl_rules', admin, (r) => ({ title: String(r.description) || `${String(r.table)} ${String(r.operation)} rule`, url: `/acl/${String(r.id)}` })),
      simple(aiAgents, 'ai_agents', admin, (r) => ({ title: String(r.name), url: `/agents/${String(r.id)}` })),
      simple(topics, 'topics', admin, (r) => ({ title: String(r.name), url: `/topics/${String(r.id)}` })),
      simple(tableFields, 'table_fields', admin, (r) => ({
        title: String(r.label) || String(r.key),
        detail: String(r.table),
        url: `/tables/${String(r.table)}/fields/${String(r.key)}`,
      })),
      simple(configSets, 'config_sets', admin, (r) => ({ title: String(r.name), url: `/config-sets/${String(r.id)}` })),
      simple(agentSessions, 'agent_sessions', admin, (r) => ({
        title: `${String(r.userName)} with ${String(r.agentName)}`,
        url: `/agent-sessions/${String(r.id)}`,
      })),
    ];
  }

  /**
   * Tickets, subtasks, articles and people by number, Sys ID, title or name, grouped by type.
   * `exact` is the one record a number or Sys ID names, to open straight away.
   */
  async search(user: User, text: string, limit: number) {
    const q = text.trim();
    const exact = isSysId(q)
      ? await quietly(() => this.lookup(user, q))
      : TICKET_NUMBER.test(q)
        ? await quietly(async () => {
            const t = await this.tickets.findOne(user, q);
            return { table: 'tickets', id: t.id, number: t.number, title: t.title, url: `/tickets/${t.number}` };
          })
        : SUBTASK_NUMBER.test(q) && this.access.can(user, 'subtasks', 'read')
          ? await quietly(async () => {
              const s = await this.subtasks.findOne(user, q);
              return { table: 'subtasks', id: s.id, number: s.number, title: s.title, url: `/subtasks/${s.number}` };
            })
          : PROBLEM_NUMBER.test(q)
            ? await quietly(async () => {
                const p = await this.problems.findOne(user, q);
                return { table: 'problems', id: p.id, number: p.number, title: p.title, url: `/problems/${p.number}` };
              })
            : CHANGE_NUMBER.test(q)
              ? await quietly(async () => {
                  const c = await this.changes.findOne(user, q);
                  return { table: 'changes', id: c.id, number: c.number, title: c.title, url: `/changes/${c.number}` };
                })
              : COMPANY_NUMBER.test(q) && this.access.can(user, 'companies', 'read')
                ? await quietly(async () => companyHit(await this.companies.findOne(user, q)))
                : DEAL_NUMBER.test(q) && this.access.can(user, 'deals', 'read')
                  ? await quietly(async () => dealHit(await this.deals.findOne(user, q)))
                  : QUOTE_NUMBER.test(q) || INVOICE_NUMBER.test(q)
                    ? await quietly(async () => documentHit(QUOTE_NUMBER.test(q) ? 'quote' : 'invoice', await this.documents.findOne(user, QUOTE_NUMBER.test(q) ? 'quote' : 'invoice', q)))
                  : // An asset's tag can look like any word, so only one that exists counts.
                    ASSET_TAG.test(q)
                    ? await quietly(async () => assetHit(await this.assets.findOne(user, q)))
                    : null;
    // A Sys ID names one record: the groups would only repeat it.
    if (isSysId(q)) return { query: q, exact, groups: [] };

    const groups = await Promise.all([this.ticketHits(user, q, limit), this.subtaskHits(user, q, limit), this.problemHits(user, q, limit), this.changeHits(user, q, limit), this.assetHits(user, q, limit), this.companyHits(user, q, limit), this.contactHits(user, q, limit), this.dealHits(user, q, limit), this.documentHits(user, 'quote', q, limit), this.documentHits(user, 'invoice', q, limit), this.articleHits(user, q, limit), this.peopleHits(user, q, limit)]);
    return { query: q, exact, groups: groups.filter((g): g is SearchGroup => !!g && g.items.length > 0) };
  }

  private async ticketHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.tickets.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return {
      type: 'tickets',
      label: 'Tickets',
      total: page.total,
      more: `/tickets?status=&q=${encodeURIComponent(q)}`,
      items: page.items.map((t) => ({ table: 'tickets', id: t.id, number: t.number, title: t.title, detail: STATUS_LABEL[t.status], url: `/tickets/${t.number}` })),
    };
  }

  private async subtaskHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    if (!this.access.can(user, 'subtasks', 'read')) return null;
    const page = await quietly(() => this.subtasks.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return {
      type: 'subtasks',
      label: 'Subtasks',
      total: page.total,
      more: `/subtasks?state=&q=${encodeURIComponent(q)}`,
      items: page.items.map((s) => ({ table: 'subtasks', id: s.id, number: s.number, title: s.title, detail: s.parent.number, url: `/subtasks/${s.number}` })),
    };
  }

  private async problemHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.problems.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return {
      type: 'problems',
      label: 'Problems',
      total: page.total,
      more: `/problems?state=&q=${encodeURIComponent(q)}`,
      items: page.items.map((p) => ({ table: 'problems', id: p.id, number: p.number, title: p.title, url: `/problems/${p.number}` })),
    };
  }

  private async changeHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.changes.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return {
      type: 'changes',
      label: 'Changes',
      total: page.total,
      more: `/changes?state=&q=${encodeURIComponent(q)}`,
      items: page.items.map((c) => ({ table: 'changes', id: c.id, number: c.number, title: c.title, url: `/changes/${c.number}` })),
    };
  }

  private async assetHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.assets.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return { type: 'assets', label: 'Assets', total: page.total, more: `/assets?status=&q=${encodeURIComponent(q)}`, items: page.items.map(assetHit) };
  }

  private async companyHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.companies.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return { type: 'companies', label: 'Companies', total: page.total, more: `/crm/companies?status=&q=${encodeURIComponent(q)}`, items: page.items.map(companyHit) };
  }

  private async dealHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.deals.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return { type: 'deals', label: 'Deals', total: page.total, more: `/crm/deals?kind=&q=${encodeURIComponent(q)}`, items: page.items.map(dealHit) };
  }

  private async documentHits(user: User, kind: SalesDocumentKind, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.documents.findAll(user, kind, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    const type = kind === 'quote' ? ('quotes' as const) : ('invoices' as const);
    return { type, label: kind === 'quote' ? 'Quotes' : 'Invoices', total: page.total, more: `/crm/${type}?status=&q=${encodeURIComponent(q)}`, items: page.items.map((d) => documentHit(kind, d)) };
  }

  private async contactHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    const page = await quietly(() => this.contacts.findAll(user, { q, page: 1, pageSize: limit }));
    if (!page) return null;
    return { type: 'contacts', label: 'Contacts', total: page.total, more: `/crm/contacts?active=&q=${encodeURIComponent(q)}`, items: page.items.map(contactHit) };
  }

  private async articleHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    if (!this.access.can(user, 'knowledge', 'read')) return null;
    const rows = await quietly(() => this.kb.list(user, { q, limit }));
    if (!rows) return null;
    return {
      type: 'articles',
      label: 'Articles',
      more: `/kb?q=${encodeURIComponent(q)}`,
      items: rows.map((a) => ({ table: 'kb_articles', id: a.id, title: a.title, detail: a.status === 'published' ? undefined : a.status, url: `/kb/${a.slug}` })),
    };
  }

  private async peopleHits(user: User, q: string, limit: number): Promise<SearchGroup | null> {
    if (!this.access.can(user, 'users', 'read')) return null;
    const match: SQL = or(ilike(users.name, likeContains(q)), ilike(users.email, likeContains(q)))!;
    const rows = await this.db
      .select({ id: users.id, name: users.name, email: users.email, active: users.active })
      .from(users)
      .where(and(inOrg(users.orgId), match))
      .orderBy(asc(users.name))
      .limit(limit);
    return {
      type: 'people',
      label: 'People',
      more: `/users?q=${encodeURIComponent(q)}`,
      items: rows.map((u) => ({ table: 'users', id: u.id, title: u.name, detail: u.active ? u.email : `${u.email} (inactive)`, url: `/users/${u.id}` })),
    };
  }
}
