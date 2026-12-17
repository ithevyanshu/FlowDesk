import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import { ticketRefSchema } from '../tickets/tickets.schemas.js';
import {
  createSubtaskSchema,
  listSubtasksSchema,
  subtaskRefSchema,
  subtaskTransitionSchema,
  updateSubtaskSchema,
  type CreateSubtaskDto,
  type ListSubtasksQuery,
  type SubtaskTransitionDto,
  type UpdateSubtaskDto,
} from './subtasks.schemas.js';
import { SubtasksService } from './subtasks.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

/** SubtasksService checks SubtaskPolicy, and the parent ticket's own access. */
@Controller()
@Can.Anyone()
export class SubtasksController {
  constructor(private readonly subtasks: SubtasksService) {}

  @Post('tickets/:ref/subtasks')
  @RateLimit('records')
  create(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: createSubtaskSchema }) body: CreateSubtaskDto) {
    return this.subtasks.create(user, ref, body);
  }

  @Get('subtasks')
  findAll(@CurrentUser() user: User, @Query({ schema: listSubtasksSchema }) query: ListSubtasksQuery) {
    return this.subtasks.findAll(user, query);
  }

  @Get('subtasks/:ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: subtaskRefSchema }) ref: string) {
    return this.subtasks.findOne(user, ref);
  }

  @Patch('subtasks/:ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: subtaskRefSchema }) ref: string, @Body({ schema: updateSubtaskSchema }) body: UpdateSubtaskDto) {
    return this.subtasks.update(user, ref, body);
  }

  @Post('subtasks/:ref/transitions')
  @HttpCode(200)
  transition(@CurrentUser() user: User, @Param('ref', { schema: subtaskRefSchema }) ref: string, @Body({ schema: subtaskTransitionSchema }) body: SubtaskTransitionDto) {
    return this.subtasks.transition(user, ref, body);
  }

  @Get('subtasks/:ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: subtaskRefSchema }) ref: string) {
    return this.subtasks.activity(user, ref);
  }
}
