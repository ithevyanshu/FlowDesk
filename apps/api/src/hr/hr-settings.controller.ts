import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { User } from '../users/user.js';
import { HrPolicy } from './hr.policy.js';
import { idSchema } from './hr.schemas.js';
import { HrSettingsService } from './hr-settings.service.js';
import { calendarSchema, daySchema, holidaySchema, leaveSettingsSchema } from './leave/leave.schemas.js';

@Controller('hr')
export class HrSettingsController {
  constructor(private readonly settings: HrSettingsService) {}

  @Get('settings')
  @Can(HrPolicy, 'manage')
  get() {
    return this.settings.get();
  }

  @Patch('settings')
  @Can(HrPolicy, 'manage')
  update(@CurrentUser() user: User, @Body({ schema: leaveSettingsSchema }) body: z.infer<typeof leaveSettingsSchema>) {
    return this.settings.update(user, body);
  }

  @Get('calendars')
  @Can(HrPolicy, 'manage')
  calendars() {
    return this.settings.listCalendars();
  }

  @Post('calendars')
  @Can(HrPolicy, 'manage')
  addCalendar(@CurrentUser() user: User, @Body({ schema: calendarSchema }) body: z.infer<typeof calendarSchema>) {
    return this.settings.addCalendar(user, body);
  }

  @Put('calendars/:id/holidays/:day')
  @Can(HrPolicy, 'manage')
  setHoliday(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Param('day', { schema: daySchema }) day: string, @Body({ schema: holidaySchema }) body: { name: string }) {
    return this.settings.setHoliday(user, id, day, body.name);
  }

  @Delete('calendars/:id/holidays/:day')
  @Can(HrPolicy, 'manage')
  removeHoliday(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Param('day', { schema: daySchema }) day: string) {
    return this.settings.setHoliday(user, id, day, null);
  }
}
