import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { OpenToCustomers } from '../access/customer-access.js';
import type { User } from '../users/user.js';
import { CatalogPolicy } from './catalog.policy.js';
import {
  createCatalogItemSchema,
  listCatalogSchema,
  updateCatalogItemSchema,
  uuidSchema,
  type CreateCatalogItemDto,
  type UpdateCatalogItemDto,
} from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

@Controller('catalog-items')
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  /** Everyone orders from the catalog; admins may ask for all items with their chains. */
  @Get()
  @OpenToCustomers()
  @Can.Anyone()
  async list(@CurrentUser() user: User, @Query({ schema: listCatalogSchema }) query: { all?: 'true' | 'false' }) {
    if (query.all !== 'true') return this.catalogService.listActive(user);
    if (!(await this.authorizationService.can(CatalogPolicy, 'manage', user))) throw new ForbiddenException();
    return this.catalogService.listAll();
  }

  @Post()
  @Can(CatalogPolicy, 'create')
  create(@CurrentUser('id') actorId: string, @Body({ schema: createCatalogItemSchema }) body: CreateCatalogItemDto) {
    return this.catalogService.create(actorId, body);
  }

  @Patch(':id')
  @Can(CatalogPolicy, 'manage')
  update(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateCatalogItemSchema }) body: UpdateCatalogItemDto,
  ) {
    return this.catalogService.update(actorId, id, body);
  }
}
