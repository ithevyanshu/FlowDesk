import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { User } from '../users/user.js';
import { InboxService } from './inbox.service.js';
import { RulesPolicy } from './rules.policy.js';
import { previewSchema, readSchema, ruleSchema, switchSchema, type PreviewDto, type RuleDto } from './rules.schemas.js';
import { RulesService } from './rules.service.js';

const idSchema = z.uuid();

/** Rules that tell people when a record starts to meet some conditions. */
@Controller('notification-rules')
@Can(RulesPolicy, 'manage')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  list() {
    return this.rules.list();
  }

  @Get('options')
  options() {
    return this.rules.options();
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body({ schema: previewSchema }) body: PreviewDto) {
    return this.rules.preview(body);
  }

  @Post()
  create(@CurrentUser('id') actorId: string, @Body({ schema: ruleSchema }) body: RuleDto) {
    return this.rules.create(actorId, body);
  }

  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.rules.get(id);
  }

  @Put(':id')
  replace(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: ruleSchema }) body: RuleDto) {
    return this.rules.update(actorId, id, body);
  }

  /** On or off. */
  @Patch(':id')
  switch(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: switchSchema }) body: { active: boolean }) {
    return this.rules.update(actorId, id, body);
  }

  @Post(':id/test')
  @HttpCode(200)
  test(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.rules.test(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string) {
    await this.rules.remove(actorId, id);
  }
}

/** Someone's own notifications. */
@Controller('notifications')
@Can.Anyone()
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.inbox.list(userId);
  }

  @Post('read')
  @HttpCode(200)
  read(@CurrentUser('id') userId: string, @Body({ schema: readSchema }) { ids }: { ids?: string[] }) {
    return this.inbox.read(userId, ids);
  }
}
