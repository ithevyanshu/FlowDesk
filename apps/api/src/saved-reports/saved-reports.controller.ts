import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can, Policy } from '@nestjs/authorization';
import { z } from 'zod';
import { RULE_TABLES, type ReportDefinition, type RuleTable } from '../database/schema.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { usesDesk, type User } from '../users/user.js';
import { ReportRunner } from './report-runner.service.js';
import { definitionSchema, reportSchema, type ReportDto } from './saved-reports.schemas.js';
import { SavedReportsService } from './saved-reports.service.js';

const idSchema = z.uuid();

@Policy()
export class SavedReportsPolicy {
  /** For the desk. What's in a report follows the reader's own access. */
  use(user: User | null) {
    return usesDesk(user);
  }
}

@Controller('saved-reports')
@Can(SavedReportsPolicy, 'use')
export class SavedReportsController {
  constructor(
    private readonly reports: SavedReportsService,
    private readonly runner: ReportRunner,
  ) {}

  @Get()
  list(@CurrentUser() user: User) {
    return this.reports.list(user);
  }

  @Get('people')
  people() {
    return this.reports.people();
  }

  @Get('columns/:table')
  columns(@CurrentUser() user: User, @Param('table', { schema: z.enum(RULE_TABLES) }) table: RuleTable) {
    return this.runner.columns(user, table);
  }

  /** What a report would show, before it's saved. */
  @Post('preview')
  @HttpCode(200)
  preview(@CurrentUser() user: User, @Body({ schema: definitionSchema }) body: ReportDefinition) {
    return this.runner.run(user, body, 50);
  }

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: reportSchema }) body: ReportDto) {
    return this.reports.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.reports.get(user, id);
  }

  @Put(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: reportSchema }) body: ReportDto) {
    return this.reports.update(user, id, body);
  }

  @Get(':id/result')
  result(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.reports.run(user, id);
  }

  @Get(':id/csv')
  async csv(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    const { name, body } = await this.reports.csv(user, id);
    const file = name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';
    return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}.csv"`, 'Cache-Control': 'no-store' } });
  }

  @Post(':id/send-to-me')
  @HttpCode(204)
  @RateLimit('records')
  async sendToMe(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    await this.reports.sendToMe(user, id);
  }

  @Post(':id/stop-sending-me')
  @HttpCode(204)
  async leave(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    await this.reports.leave(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    await this.reports.remove(user, id);
  }
}
