import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import {
  activityIdSchema,
  activityOwnersSchema,
  createActivitySchema,
  listActivitiesSchema,
  updateActivitySchema,
  type ActivityOwnersQuery,
  type CreateActivityDto,
  type ListActivitiesQuery,
  type UpdateActivityDto,
} from './activities.schemas.js';
import { ActivitiesService } from './activities.service.js';
import { ActivityPolicy } from './crm.policies.js';

/** ActivitiesService checks the record each activity is on. */
@Controller('activities')
@Can(ActivityPolicy, 'read')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createActivitySchema }) body: CreateActivityDto) {
    return this.activities.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listActivitiesSchema }) query: ListActivitiesQuery) {
    return this.activities.findAll(user, query);
  }

  /** Who can be given an activity on this record. */
  @Get('owners')
  owners(@CurrentUser() user: User, @Query({ schema: activityOwnersSchema }) query: ActivityOwnersQuery) {
    return this.activities.owners(user, query);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: activityIdSchema }) id: string, @Body({ schema: updateActivitySchema }) body: UpdateActivityDto) {
    return this.activities.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: User, @Param('id', { schema: activityIdSchema }) id: string) {
    return this.activities.remove(user, id);
  }
}
