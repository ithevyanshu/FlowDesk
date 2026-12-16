import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { catalogItems, categories, groups } from '../database/schema.js';

/** Lookups the ticket forms need. Admin editing of these arrives with ITSM-7 and ITSM-9. */
@Controller()
@Can.Anyone()
export class ReferenceController {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  @Get('categories')
  categories() {
    return this.db
      .select({ id: categories.id, name: categories.name, description: categories.description })
      .from(categories)
      .where(eq(categories.active, true))
      .orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  @Get('catalog-items')
  catalogItems() {
    return this.db
      .select({
        id: catalogItems.id,
        name: catalogItems.name,
        description: catalogItems.description,
        categoryId: catalogItems.categoryId,
        defaultPriority: catalogItems.defaultPriority,
        requiresApproval: catalogItems.requiresApproval,
        formFields: catalogItems.formFields,
      })
      .from(catalogItems)
      .where(eq(catalogItems.active, true))
      .orderBy(asc(catalogItems.name));
  }

  @Get('groups')
  groups() {
    return this.db.select({ id: groups.id, name: groups.name }).from(groups).orderBy(asc(groups.name));
  }
}
