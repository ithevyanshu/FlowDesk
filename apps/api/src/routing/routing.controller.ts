import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import { RoutingPolicy } from './routing.policy.js';
import {
  createCategorySchema,
  createGroupSchema,
  listCategoriesSchema,
  updateCategorySchema,
  updateGroupSchema,
  uuidSchema,
  type CreateCategoryDto,
  type CreateGroupDto,
  type UpdateCategoryDto,
  type UpdateGroupDto,
} from './routing.schemas.js';
import { RoutingService } from './routing.service.js';

@Controller()
export class RoutingController {
  constructor(
    private readonly routingService: RoutingService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  @Get('groups')
  @Can(RoutingPolicy, 'view')
  listGroups() {
    return this.routingService.listGroups();
  }

  @Post('groups')
  @Can(RoutingPolicy, 'createGroups')
  createGroup(@CurrentUser('id') actorId: string, @Body({ schema: createGroupSchema }) body: CreateGroupDto) {
    return this.routingService.createGroup(actorId, body);
  }

  @Patch('groups/:id')
  @Can(RoutingPolicy, 'manage')
  updateGroup(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateGroupSchema }) body: UpdateGroupDto,
  ) {
    return this.routingService.updateGroup(actorId, id, body);
  }

  @Put('groups/:id/members/:userId')
  @HttpCode(204)
  @Can(RoutingPolicy, 'manage')
  addMember(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: uuidSchema }) id: string,
    @Param('userId', { schema: uuidSchema }) userId: string,
  ) {
    return this.routingService.addMember(actorId, id, userId);
  }

  @Delete('groups/:id/members/:userId')
  @HttpCode(204)
  @Can(RoutingPolicy, 'manage')
  removeMember(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: uuidSchema }) id: string,
    @Param('userId', { schema: uuidSchema }) userId: string,
  ) {
    return this.routingService.removeMember(actorId, id, userId);
  }

  /** Everyone needs categories for the ticket form; only those who manage them see inactive ones. */
  @Get('categories')
  @Can.Anyone()
  async listCategories(@CurrentUser() user: User, @Query({ schema: listCategoriesSchema }) query: { all?: 'true' | 'false' }) {
    const all = query.all === 'true';
    if (all && !(await this.authorizationService.can(RoutingPolicy, 'manageCategories', user))) {
      throw new ForbiddenException();
    }
    return this.routingService.listCategories(all);
  }

  @Post('categories')
  @Can(RoutingPolicy, 'createCategories')
  createCategory(@CurrentUser('id') actorId: string, @Body({ schema: createCategorySchema }) body: CreateCategoryDto) {
    return this.routingService.createCategory(actorId, body);
  }

  @Patch('categories/:id')
  @Can(RoutingPolicy, 'manageCategories')
  updateCategory(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryDto,
  ) {
    return this.routingService.updateCategory(actorId, id, body);
  }
}
