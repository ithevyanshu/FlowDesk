import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { toCsv } from '../../data-transfer/formats.js';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import type { User } from '../../users/user.js';
import { HrPolicy } from '../hr.policy.js';
import { employeeRefSchema, idSchema } from '../hr.schemas.js';
import {
  adjustLeaveSchema,
  askLeaveSchema,
  createLeaveTypeSchema,
  decideLeaveSchema,
  importLeaveSchema,
  leaveRangeSchema,
  leaveReportSchema,
  leaveSpanSchema,
  listLeaveSchema,
  standInSchema,
  updateLeaveTypeSchema,
  type AdjustLeaveDto,
  type AskLeaveDto,
  type CreateLeaveTypeDto,
  type DecideLeaveDto,
  type LeaveSpanDto,
  type UpdateLeaveTypeDto,
} from './leave.schemas.js';
import { LeaveService } from './leave.service.js';

/** `use` is everyone inside: LeaveService decides whose leave they may see, ask for and decide. */
@Controller('hr')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('leave/mine')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  mine(@CurrentUser() user: User) {
    return this.leave.mine(user);
  }

  @Get('leave')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: User, @Query({ schema: listLeaveSchema }) query: z.infer<typeof listLeaveSchema>) {
    return this.leave.list(user, query.state);
  }

  @Post('leave')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  ask(@CurrentUser() user: User, @Body({ schema: askLeaveSchema }) body: AskLeaveDto) {
    return this.leave.ask(user, body);
  }

  @Post('leave/preview')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  preview(@CurrentUser() user: User, @Body({ schema: leaveSpanSchema }) body: LeaveSpanDto) {
    return this.leave.preview(user, body);
  }

  @Get('leave/calendar')
  @Can(HrPolicy, 'use')
  calendar(@CurrentUser() user: User, @Query({ schema: leaveRangeSchema }) query: z.infer<typeof leaveRangeSchema>) {
    return this.leave.calendar(user, query);
  }

  @Put('leave/stand-in')
  @Can(HrPolicy, 'use')
  standIn(@CurrentUser() user: User, @Body({ schema: standInSchema }) body: z.infer<typeof standInSchema>) {
    return this.leave.standIn(user, body.employee);
  }

  @Get('leave/types')
  @Can(HrPolicy, 'use')
  types() {
    return this.leave.types();
  }

  @Post('leave/types')
  @Can(HrPolicy, 'manage')
  addType(@CurrentUser() user: User, @Body({ schema: createLeaveTypeSchema }) body: CreateLeaveTypeDto) {
    return this.leave.addType(user, body);
  }

  @Post('leave/types/starter')
  @Can(HrPolicy, 'manage')
  addStarter(@CurrentUser() user: User) {
    return this.leave.addStarter(user);
  }

  @Patch('leave/types/:id')
  @Can(HrPolicy, 'manage')
  updateType(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateLeaveTypeSchema }) body: UpdateLeaveTypeDto) {
    return this.leave.updateType(user, id, body);
  }

  @Get('leave/report')
  @Can(HrPolicy, 'manage')
  @Header('Cache-Control', 'no-store')
  async report(@Query({ schema: leaveReportSchema }) { year, format }: z.infer<typeof leaveReportSchema>) {
    const report = await this.leave.report(year);
    if (format === 'json') return report;
    const columns = [
      { key: 'number', label: 'Employee' },
      { key: 'name', label: 'Name' },
      { key: 'type', label: 'Leave type' },
      { key: 'brought', label: 'Brought forward' },
      { key: 'credited', label: 'Credited' },
      { key: 'used', label: 'Used' },
      { key: 'balance', label: 'Balance' },
    ];
    return new StreamableFile(Buffer.from(toCsv(columns, report.rows)), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="leave-${report.from}.csv"` });
  }

  @Post('leave/opening')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  opening(@CurrentUser() user: User, @Body({ schema: importLeaveSchema }) body: z.infer<typeof importLeaveSchema>) {
    return this.leave.importOpening(user, body.csv, body.dryRun);
  }

  @Post('leave/:id/decide')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  decide(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: decideLeaveSchema }) body: DecideLeaveDto) {
    return this.leave.decide(user, id, body);
  }

  @Post('leave/:id/cancel')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  cancel(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.leave.cancel(user, id);
  }

  @Get('employees/:ref/leave')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  ofEmployee(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.leave.ofEmployee(user, ref);
  }

  /** A correcting entry: balances are never typed over. */
  @Post('employees/:ref/leave')
  @Can(HrPolicy, 'manage')
  adjust(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Body({ schema: adjustLeaveSchema }) body: AdjustLeaveDto) {
    return this.leave.adjust(user, ref, body);
  }
}
