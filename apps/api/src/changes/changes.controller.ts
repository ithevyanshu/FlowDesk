import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { decisionSchema, type DecisionDto } from '../tickets/approvals.schemas.js';
import type { User } from '../users/user.js';
import { ChangeApprovalsService } from './change-approvals.service.js';
import { ChangePolicy } from './change.policy.js';
import { ChangeSetupService } from './change-setup.service.js';
import {
  blackoutSchema,
  calendarSchema,
  changeRefSchema,
  changeSettingsSchema,
  changeTransitionSchema,
  createChangeSchema,
  linkedRefSchema,
  linkSchema,
  listChangesSchema,
  templateSchema,
  updateChangeSchema,
  type BlackoutDto,
  type CalendarQuery,
  type ChangeSettingsDto,
  type ChangeTransitionDto,
  type CreateChangeDto,
  type ListChangesQuery,
  type TemplateDto,
  type UpdateChangeDto,
} from './changes.schemas.js';
import { ChangesService } from './changes.service.js';

const id = z.uuid();

/** How changes are run: read by anyone who may see changes, set by admins (ChangeSetupService checks). */
@Controller('change-setup')
@Can(ChangePolicy, 'list')
export class ChangeSetupController {
  constructor(private readonly setup: ChangeSetupService) {}

  @Get()
  async all() {
    const [settings, templates, blackouts, services] = await Promise.all([this.setup.settings(), this.setup.templates(), this.setup.blackouts(), this.setup.serviceNames()]);
    return { settings, templates, blackouts, services };
  }

  @Patch('settings')
  settings(@CurrentUser() user: User, @Body({ schema: changeSettingsSchema }) body: ChangeSettingsDto) {
    return this.setup.updateSettings(user, body);
  }

  @Post('templates')
  addTemplate(@CurrentUser() user: User, @Body({ schema: templateSchema }) body: TemplateDto) {
    return this.setup.saveTemplate(user, null, body);
  }

  @Put('templates/:id')
  changeTemplate(@CurrentUser() user: User, @Param('id', { schema: id }) templateId: string, @Body({ schema: templateSchema }) body: TemplateDto) {
    return this.setup.saveTemplate(user, templateId, body);
  }

  @Post('blackouts')
  addBlackout(@CurrentUser() user: User, @Body({ schema: blackoutSchema }) body: BlackoutDto) {
    return this.setup.saveBlackout(user, null, body);
  }

  @Put('blackouts/:id')
  changeBlackout(@CurrentUser() user: User, @Param('id', { schema: id }) blackoutId: string, @Body({ schema: blackoutSchema }) body: BlackoutDto) {
    return this.setup.saveBlackout(user, blackoutId, body);
  }

  @Delete('blackouts/:id')
  @HttpCode(204)
  removeBlackout(@CurrentUser() user: User, @Param('id', { schema: id }) blackoutId: string) {
    return this.setup.removeBlackout(user, blackoutId);
  }
}

/** ChangesService and ChangeApprovalsService check ChangePolicy, and each linked record's own access. */
@Controller('changes')
@Can.Anyone()
export class ChangesController {
  constructor(
    private readonly changes: ChangesService,
    private readonly approvals: ChangeApprovalsService,
  ) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createChangeSchema }) body: CreateChangeDto) {
    return this.changes.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listChangesSchema }) query: ListChangesQuery) {
    return this.changes.findAll(user, query);
  }

  /** Planned changes and blackouts between two moments, with the changes that clash. */
  @Get('calendar')
  calendar(@CurrentUser() user: User, @Query({ schema: calendarSchema }) query: CalendarQuery) {
    return this.changes.calendar(user, query);
  }

  /** The changes an incident, request or problem is linked to. */
  @Get('linked/:record')
  linked(@CurrentUser() user: User, @Param('record', { schema: linkedRefSchema }) record: string) {
    return this.changes.linkedTo(user, record);
  }

  @Get(':ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string) {
    return this.changes.findOne(user, ref);
  }

  @Patch(':ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string, @Body({ schema: updateChangeSchema }) body: UpdateChangeDto) {
    return this.changes.update(user, ref, body);
  }

  @Post(':ref/transitions')
  @HttpCode(200)
  transition(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string, @Body({ schema: changeTransitionSchema }) body: ChangeTransitionDto) {
    return this.changes.transition(user, ref, body);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string) {
    return this.changes.activity(user, ref);
  }

  @Get(':ref/approvals')
  chain(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string) {
    return this.approvals.chain(user, ref);
  }

  @Post(':ref/approvals')
  @HttpCode(200)
  decide(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string, @Body({ schema: decisionSchema }) body: DecisionDto) {
    return this.approvals.decide(user, ref, body);
  }

  @Post(':ref/links')
  @HttpCode(200)
  link(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string, @Body({ schema: linkSchema }) body: { record: string }) {
    return this.changes.link(user, ref, body.record);
  }

  @Delete(':ref/links/:record')
  unlink(@CurrentUser() user: User, @Param('ref', { schema: changeRefSchema }) ref: string, @Param('record', { schema: linkedRefSchema }) record: string) {
    return this.changes.unlink(user, ref, record);
  }
}
