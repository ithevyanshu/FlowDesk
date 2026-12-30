import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { hasRole, type User } from '../users/user.js';
import { mailboxSchema, type MailboxDto } from './inbound-mail.schemas.js';
import { InboundMailService } from './inbound-mail.service.js';

/** The workspace's support mailbox. Admins only. */
@Controller('inbound-mail')
@Can.Anyone()
export class InboundMailController {
  constructor(private readonly inbound: InboundMailService) {}

  /** The settings (never the password), the connection's state and the last 50 emails. */
  @Get()
  get(@CurrentUser() user: User) {
    this.admin(user);
    return this.inbound.overview();
  }

  /** Saves the settings, then tries the connection; the answer says how that went. */
  @Put()
  save(@CurrentUser() user: User, @Body({ schema: mailboxSchema }) body: MailboxDto) {
    this.admin(user);
    return this.inbound.save(user, body);
  }

  /** Reads the mailbox now instead of at the next poll. */
  @Post('check')
  @HttpCode(200)
  check(@CurrentUser() user: User) {
    this.admin(user);
    return this.inbound.check();
  }

  /** Handles an email that was held because nothing proved its sender. */
  @Post('emails/:id/release')
  @HttpCode(200)
  release(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    this.admin(user);
    return this.inbound.release(user, id);
  }

  @Post('emails/:id/discard')
  @HttpCode(200)
  discard(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string) {
    this.admin(user);
    return this.inbound.discard(id);
  }

  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() user: User) {
    this.admin(user);
    await this.inbound.remove(user);
  }

  private admin(user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins set up the support mailbox');
  }
}
