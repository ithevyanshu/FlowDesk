import { Controller, Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { catalogItems } from '../database/schema.js';

/** Lookups the ticket forms need. Catalog admin arrives with ITSM-9. */
@Controller()
@Can.Anyone()
export class ReferenceController {
  constructor(@InjectDrizzle() private readonly db: Db) {}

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
}
