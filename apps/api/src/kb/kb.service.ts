import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, like, ne, or, sql, type SQL } from 'drizzle-orm';
import { FieldsService } from '../fields/fields.service.js';
import type { Db } from '../database/db.js';
import { auditLog, categories, kbArticles, kbSearchVector, problems, users } from '../database/schema.js';
import { AccessService } from '../access/access.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { isCustomer, type User } from '../users/user.js';
import type { CreateArticleDto, ListArticlesQuery, UpdateArticleDto } from './kb.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Changes = Record<string, { from: unknown; to: unknown }>;

/**
 * A prefix query that matches any of the words, so a ticket title like "VPN
 * won't connect from home" finds the VPN article; ranking puts the articles
 * matching most words first. A word with a hyphen is looked for whole, or it would find every
 * word that starts like its parts ("wi-fi" and "file"). Only letters and digits reach to_tsquery.
 */
export function searchQuery(q: string) {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) ?? [];
  // The t of "won't" would match everything that starts with a t.
  const telling = words.filter((w) => w.length > 1);
  return (
    (telling.length ? telling : words)
      .slice(0, 12)
      .map((w) => `${w.replaceAll('-', '')}:*`)
      .join(' | ') || null
  );
}

/** Plain text for a list: the Markdown marks dropped, the first couple of lines. */
export function excerpt(body: string, length = 180) {
  const text = body
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|[-*]\s+|\d+\.\s+|>\s?)/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > length ? `${text.slice(0, length).replace(/\s+\S*$/, '')}…` : text;
}

export function slugify(title: string) {
  return (
    title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '') || 'article'
  );
}

@Injectable()
export class KbService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
  ) {}

  async list(user: User, query: ListArticlesQuery) {
    const filters: SQL[] = [inOrg(kbArticles.orgId)];
    if (!this.access.can(user, 'knowledge', 'read')) throw new ForbiddenException();
    // Readers see published articles only, whatever they ask for; writers see drafts too.
    if (!this.access.can(user, 'knowledge', 'write')) filters.push(eq(kbArticles.status, 'published'));
    else if (query.status) filters.push(eq(kbArticles.status, query.status));
    else filters.push(ne(kbArticles.status, 'archived'));
    // Customers aren't shown categories, which are how the desk sorts its work, nor may they filter by one.
    const outside = isCustomer(user);
    if (outside) filters.push(eq(kbArticles.visibility, 'customers'));
    else if (query.categoryId) filters.push(eq(kbArticles.categoryId, query.categoryId));
    const tsq = query.q ? searchQuery(query.q) : null;
    if (query.q && !tsq) return [];
    const vector = kbSearchVector(kbArticles.title, kbArticles.body);
    if (tsq) filters.push(sql`${vector} @@ to_tsquery('english', ${tsq})`);

    const rows = await this.db
      .select({
        id: kbArticles.id,
        slug: kbArticles.slug,
        title: kbArticles.title,
        body: kbArticles.body,
        status: kbArticles.status,
        visibility: kbArticles.visibility,
        category: { id: categories.id, name: categories.name },
        publishedAt: kbArticles.publishedAt,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .leftJoin(categories, eq(categories.id, kbArticles.categoryId))
      .where(and(...filters))
      .orderBy(...(tsq ? [sql`ts_rank(${vector}, to_tsquery('english', ${tsq})) desc`] : []), desc(kbArticles.updatedAt))
      .limit(query.limit);
    return rows.map(({ body, category, ...row }) => ({ ...row, category: category?.id && !outside ? category : null, excerpt: excerpt(body) }));
  }

  /** The article, if the user may read it; drafts look missing to requesters. */
  async get(user: User, slug: string) {
    const [row] = await this.db
      .select({
        id: kbArticles.id,
        slug: kbArticles.slug,
        title: kbArticles.title,
        body: kbArticles.body,
        status: kbArticles.status,
        visibility: kbArticles.visibility,
        category: { id: categories.id, name: categories.name },
        authorName: users.name,
        custom: kbArticles.custom,
        publishedAt: kbArticles.publishedAt,
        createdAt: kbArticles.createdAt,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .leftJoin(categories, eq(categories.id, kbArticles.categoryId))
      .innerJoin(users, eq(users.id, kbArticles.authorId))
      .where(and(eq(kbArticles.slug, slug), inOrg(kbArticles.orgId)));
    const canEdit = this.access.can(user, 'knowledge', 'write');
    const canRead = row && (row.status === 'published' ? this.access.can(user, 'knowledge', 'read') : canEdit);
    // One that isn't for customers doesn't exist, as far as a customer can tell.
    const outside = isCustomer(user);
    if (!row || !canRead || (outside && row.visibility !== 'customers')) throw new NotFoundException('Article not found');
    if (outside) {
      const { id, title, body, status, publishedAt, updatedAt } = row;
      return { id, slug: row.slug, title, body, status, publishedAt, updatedAt, category: null, canEdit: false, problem: null };
    }
    // The problem an article's workaround came from, for people who may see problems.
    const [problem] = this.access.can(user, 'problems', 'read')
      ? await this.db.select({ number: problems.number, title: problems.title }).from(problems).where(eq(problems.articleId, row.id))
      : [];
    return { ...row, category: row.category?.id ? row.category : null, canEdit, problem: problem ?? null };
  }

  async create(user: User, input: CreateArticleDto) {
    await this.checkCategory(input.categoryId);
    const status = input.status ?? 'draft';
    const custom = this.fields.prepare('knowledge', { values: this.fields.valuesOf('knowledge', input), custom: input.custom, state: status, scope: 'create' });
    const slug = await this.freeSlug(slugify(input.title));
    await this.db.transaction(async (tx) => {
      const [article] = await tx
        .insert(kbArticles)
        .values({
          orgId: orgId(),
          title: input.title,
          slug,
          body: input.body,
          categoryId: input.categoryId ?? null,
          status,
          visibility: input.visibility,
          authorId: user.id,
          publishedAt: status === 'published' ? new Date() : null,
          custom,
        })
        .returning({ id: kbArticles.id });
      await this.audit(tx, article.id, user.id, 'created', { title: { from: null, to: input.title }, status: { from: null, to: status }, ...(input.visibility && { visibility: { from: null, to: input.visibility } }) });
    });
    return this.get(user, slug);
  }

  /** The slug stays as it was when the title changes, so links keep working. */
  async update(user: User, slug: string, input: UpdateArticleDto) {
    const article = await this.db.query.kbArticles.findFirst({ where: and(eq(kbArticles.slug, slug), inOrg(kbArticles.orgId)) });
    if (!article) throw new NotFoundException('Article not found');
    if (input.categoryId !== undefined) await this.checkCategory(input.categoryId);
    const changes: Changes = {};
    const set: Partial<typeof kbArticles.$inferInsert> = {};
    if (input.title !== undefined && input.title !== article.title) {
      set.title = input.title;
      changes.title = { from: article.title, to: input.title };
    }
    if (input.body !== undefined && input.body !== article.body) {
      set.body = input.body;
      // The text itself is in the article; the history notes that it changed.
      changes.body = { from: null, to: 'edited' };
    }
    if (input.categoryId !== undefined && input.categoryId !== article.categoryId) {
      set.categoryId = input.categoryId;
      changes.category = { from: article.categoryId, to: input.categoryId };
    }
    if (input.status && input.status !== article.status) {
      set.status = input.status;
      changes.status = { from: article.status, to: input.status };
      // First published stays the publication date when an article is republished.
      if (input.status === 'published' && !article.publishedAt) set.publishedAt = new Date();
    }
    if (input.visibility && input.visibility !== article.visibility) {
      set.visibility = input.visibility;
      changes.visibility = { from: article.visibility, to: input.visibility };
    }
    const custom = this.fields.prepare('knowledge', {
      values: this.fields.valuesOf('knowledge', { ...article, ...input }),
      custom: input.custom,
      before: article.custom,
      state: input.status ?? article.status,
      scope: 'update',
    });
    if (input.custom) {
      const customChanges = this.fields.describeChanges('knowledge', article.custom, custom);
      if (Object.keys(customChanges).length) {
        set.custom = custom;
        Object.assign(changes, customChanges);
      }
    }
    if (Object.keys(set).length) {
      await this.db.transaction(async (tx) => {
        await tx.update(kbArticles).set(set).where(and(eq(kbArticles.id, article.id), inOrg(kbArticles.orgId)));
        await this.audit(tx, article.id, user.id, 'updated', changes);
      });
    }
    return this.get(user, slug);
  }

  private async checkCategory(id: string | null | undefined) {
    if (!id) return;
    const category = await this.db.query.categories.findFirst({ where: and(eq(categories.id, id), inOrg(categories.orgId)) });
    if (!category?.active) throw new BadRequestException('Category not found');
  }

  /** `base`, or `base-2`, `base-3`… The unique index decides if two writers race. */
  private async freeSlug(base: string) {
    const taken = await this.db
      .select({ slug: kbArticles.slug })
      .from(kbArticles)
      .where(and(inOrg(kbArticles.orgId), or(eq(kbArticles.slug, base), like(kbArticles.slug, `${base}-%`))));
    const used = new Set(taken.map((t) => t.slug));
    if (!used.has(base)) return base;
    for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
  }

  private async audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Changes) {
    await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'kb_article', entityId, actorId, action, changes });
  }
}
