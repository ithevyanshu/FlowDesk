import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { OpenToCustomers } from '../access/customer-access.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { StatusPolicy } from './status.policy.js';
import {
  createNoticeSchema,
  listNoticesSchema,
  noticeUpdateSchema,
  serviceSchema,
  updateNoticeSchema,
  type CreateNoticeDto,
  type ListNoticesQuery,
  type NoticeUpdateDto,
  type ServiceDto,
  type UpdateNoticeDto,
} from './status.schemas.js';
import { StatusService } from './status.service.js';

/** The status page, for everyone, and what the desk and admins do with it. */
@Controller('status')
@Can(StatusPolicy, 'read')
export class StatusController {
  constructor(private readonly status: StatusService) {}

  @Get()
  @OpenToCustomers()
  page(@CurrentUser() user: User) {
    return this.status.page(user);
  }

  @Get('notices/active')
  @OpenToCustomers()
  active(@CurrentUser() user: User) {
    return this.status.active(user);
  }

  @Get('notices/past')
  @OpenToCustomers()
  past(@CurrentUser() user: User, @Query({ schema: listNoticesSchema }) query: ListNoticesQuery) {
    return this.status.past(user, query);
  }

  @Get('notices/:id')
  @OpenToCustomers()
  notice(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.status.findNotice(user, id);
  }

  @Post('notices')
  @Can(StatusPolicy, 'post')
  @RateLimit('records')
  post(@CurrentUser() user: User, @Body({ schema: createNoticeSchema }) body: CreateNoticeDto) {
    return this.status.post(user, body);
  }

  @Patch('notices/:id')
  @Can(StatusPolicy, 'update')
  edit(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: updateNoticeSchema }) body: UpdateNoticeDto) {
    return this.status.edit(user, id, body);
  }

  @Post('notices/:id/updates')
  @Can(StatusPolicy, 'update')
  update(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: noticeUpdateSchema }) body: NoticeUpdateDto) {
    return this.status.update(user, id, body);
  }

  @Post('notices/:id/affects-me')
  @HttpCode(200)
  @RateLimit('records')
  affectsMe(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.status.affectsMe(user, id);
  }

  @Get('services')
  services() {
    return this.status.services();
  }

  @Post('services')
  @Can(StatusPolicy, 'createService')
  createService(@CurrentUser() user: User, @Body({ schema: serviceSchema }) body: ServiceDto) {
    return this.status.saveService(user, null, body);
  }

  @Put('services/:id')
  @Can(StatusPolicy, 'updateService')
  updateService(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: serviceSchema }) body: ServiceDto) {
    return this.status.saveService(user, id, body);
  }

  @Put('services/:id/subscription')
  @OpenToCustomers()
  subscribe(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.status.subscribe(user, id, true);
  }

  @Delete('services/:id/subscription')
  @OpenToCustomers()
  unsubscribe(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.status.subscribe(user, id, false);
  }
}
