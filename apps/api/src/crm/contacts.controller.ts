import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { ContactsService } from './contacts.service.js';
import { ContactPolicy } from './crm.policies.js';
import { PortalAccessService } from './portal-access.service.js';
import {
  createContactSchema,
  listContactsSchema,
  portalAccessSchema,
  similarContactsSchema,
  updateContactSchema,
  type CreateContactDto,
  type ListContactsQuery,
  type PortalAccessDto,
  type SimilarContactsQuery,
  type UpdateContactDto,
} from './crm.schemas.js';

/** ContactsService checks writes, and that only admins erase. */
@Controller('contacts')
@Can(ContactPolicy, 'read')
export class ContactsController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly portal: PortalAccessService,
  ) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createContactSchema }) body: CreateContactDto) {
    return this.contacts.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listContactsSchema }) query: ListContactsQuery) {
    return this.contacts.findAll(user, query);
  }

  /** Contacts with this email already, and the companies its domain belongs to, for a form to warn or suggest. */
  @Get('similar')
  similar(@CurrentUser() user: User, @Query({ schema: similarContactsSchema }) query: SimilarContactsQuery) {
    return this.contacts.similar(user, query);
  }

  @Get(':id')
  findOne(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.contacts.findOne(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: updateContactSchema }) body: UpdateContactDto) {
    return this.contacts.update(user, id, body);
  }

  @Get(':id/activity')
  activity(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.contacts.activity(user, id);
  }

  /** Removes someone's personal data for good, from the contact and from its history. */
  @Post(':id/erase')
  @HttpCode(200)
  erase(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.portal.erase(user, id);
  }

  /** Lets them sign in to the customer portal, or changes what they see there. */
  @Put(':id/portal')
  @RateLimit('records')
  givePortal(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: portalAccessSchema }) body: PortalAccessDto) {
    return this.portal.give(user, id, body);
  }

  @Post(':id/portal/password')
  @HttpCode(200)
  resetPortalPassword(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.portal.resetPassword(user, id);
  }

  @Delete(':id/portal')
  removePortal(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    return this.portal.remove(user, id);
  }
}
