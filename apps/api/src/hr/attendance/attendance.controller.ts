import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { toCsv } from '../../data-transfer/formats.js';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import type { User } from '../../users/user.js';
import { HrPolicy } from '../hr.policy.js';
import { employeeRefSchema, idSchema } from '../hr.schemas.js';
import { daySchema } from '../leave/leave.schemas.js';
import { timeText } from './attendance-days.js';
import { askCorrectionSchema, checkSchema, decideCorrectionSchema, importAttendanceSchema, monthSchema, setDaySchema, summaryQuerySchema, type AskCorrectionDto, type DecideCorrectionDto, type SetDayDto } from './attendance.schemas.js';
import { AttendanceService } from './attendance.service.js';

@Controller('hr')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('attendance/mine')
  @Can(HrPolicy, 'use')
  mine(@CurrentUser() user: User, @Query({ schema: monthSchema }) query: z.infer<typeof monthSchema>) {
    return this.attendance.mine(user, query.month);
  }

  @Post('attendance/check')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  check(@CurrentUser() user: User, @Body({ schema: checkSchema }) body: z.infer<typeof checkSchema>) {
    return this.attendance.check(user, body.action);
  }

  @Get('attendance/corrections')
  @Can(HrPolicy, 'use')
  toDecide(@CurrentUser() user: User) {
    return this.attendance.toDecide(user);
  }

  @Post('attendance/corrections')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  ask(@CurrentUser() user: User, @Body({ schema: askCorrectionSchema }) body: AskCorrectionDto) {
    return this.attendance.ask(user, body);
  }

  @Post('attendance/corrections/:id/decide')
  @HttpCode(200)
  @Can(HrPolicy, 'use')
  decide(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: decideCorrectionSchema }) body: DecideCorrectionDto) {
    return this.attendance.decide(user, id, body);
  }

  @Get('attendance/summary')
  @Can(HrPolicy, 'use')
  async summary(@CurrentUser() user: User, @Query({ schema: summaryQuerySchema }) { month, format }: z.infer<typeof summaryQuerySchema>) {
    const summary = await this.attendance.summary(user, month);
    if (format === 'json') return summary;
    const columns = [
      { key: 'number', label: 'Employee' },
      { key: 'name', label: 'Name' },
      { key: 'present', label: 'Days attended' },
      { key: 'late', label: 'Late' },
      { key: 'short', label: 'Short' },
      { key: 'missedOut', label: 'No check-out' },
      { key: 'leave', label: 'Leave' },
      { key: 'absent', label: 'Absent' },
      { key: 'hours', label: 'Hours' },
    ];
    const rows = summary.people.map((p) => ({ ...p, hours: timeText(p.minutes) }));
    return new StreamableFile(Buffer.from(toCsv(columns, rows)), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="attendance-${summary.month}.csv"` });
  }

  @Post('attendance/import')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  import(@CurrentUser() user: User, @Body({ schema: importAttendanceSchema }) body: z.infer<typeof importAttendanceSchema>) {
    return this.attendance.import(user, body.csv, body.dryRun);
  }

  @Get('employees/:ref/attendance')
  @Can(HrPolicy, 'use')
  ofEmployee(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Query({ schema: monthSchema }) query: z.infer<typeof monthSchema>) {
    return this.attendance.ofEmployee(user, ref, query.month);
  }

  @Put('employees/:ref/attendance/:day')
  @Can(HrPolicy, 'manage')
  setDay(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Param('day', { schema: daySchema }) day: string, @Body({ schema: setDaySchema }) body: SetDayDto) {
    return this.attendance.setDay(user, ref, day, body);
  }
}
