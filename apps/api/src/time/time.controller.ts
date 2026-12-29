import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import {
  logTimeSchema,
  startTimerSchema,
  stopTimerSchema,
  timeRangeSchema,
  timeRecordSchema,
  updateTimeSchema,
  type LogTimeDto,
  type TimeRange,
  type UpdateTimeDto,
} from './time.schemas.js';
import { TimeService } from './time.service.js';

/** TimeService keeps all of it to the desk, and checks each ticket or subtask. */
@Controller('time')
@Can.Anyone()
export class TimeController {
  constructor(private readonly time: TimeService) {}

  /** Time per group, agent, category, ticket or customer between two days. */
  @Get('report')
  report(@CurrentUser() user: User, @Query({ schema: timeRangeSchema }) { by, ...range }: TimeRange) {
    return this.time.report(user, by === 'entry' ? 'group' : by, range);
  }

  @Post('timer')
  @HttpCode(200)
  start(@CurrentUser() user: User, @Body({ schema: startTimerSchema }) body: { record: string }) {
    return this.time.start(user, body.record);
  }

  @Post('timer/stop')
  @HttpCode(200)
  stop(@CurrentUser() user: User, @Body({ schema: stopTimerSchema }) body: UpdateTimeDto) {
    return this.time.stop(user, body);
  }

  /** Stops the timer without logging anything. */
  @Delete('timer')
  @HttpCode(204)
  discard(@CurrentUser() user: User) {
    return this.time.discard(user);
  }

  @Get('records/:ref')
  forRecord(@CurrentUser() user: User, @Param('ref', { schema: timeRecordSchema }) ref: string) {
    return this.time.forRecord(user, ref);
  }

  @Post('records/:ref')
  @RateLimit('records')
  log(@CurrentUser() user: User, @Param('ref', { schema: timeRecordSchema }) ref: string, @Body({ schema: logTimeSchema }) body: LogTimeDto) {
    return this.time.log(user, ref, body);
  }

  @Patch('entries/:id')
  update(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: updateTimeSchema }) body: UpdateTimeDto) {
    return this.time.update(user, id, body);
  }

  @Delete('entries/:id')
  remove(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.time.remove(user, id);
  }
}
