import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { CurrentUser } from '@nestjs/authentication';
import type { User } from '../users/user.js';
import { createTopicSchema, runTopicSchema, updateTopicSchema, whereSchema, type CreateTopicDto, type RunTopicDto, type UpdateTopicDto, type Where } from './topics.schemas.js';
import { TopicsService } from './topics.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

const idSchema = z.uuid();
const availableSchema = z.object({ where: whereSchema });

/** Topics: admins design them; the portal and the desk start and run them. */
@Controller('topics')
@Can.Anyone()
export class TopicsController {
  constructor(private readonly topics: TopicsService) {}

  @Get('available')
  available(@CurrentUser() user: User, @Query({ schema: availableSchema }) { where }: { where: Where }) {
    return this.topics.available(user, where);
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.topics.list(user);
  }

  @Post()
  create(@CurrentUser() user: User, @Body({ schema: createTopicSchema }) body: CreateTopicDto) {
    return this.topics.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.topics.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateTopicSchema }) body: UpdateTopicDto) {
    return this.topics.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    await this.topics.remove(user, id);
  }

  @Post(':id/run')
  @RateLimit('topics')
  @HttpCode(200)
  run(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: runTopicSchema }) body: RunTopicDto) {
    return this.topics.run(user, id, body);
  }
}
