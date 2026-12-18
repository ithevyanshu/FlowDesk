import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { LocksModule } from '@nestjs/locks';
import { TicketsModule } from '../tickets/tickets.module.js';
import { UsersModule } from '../users/users.module.js';
import { InboundMailController } from './inbound-mail.controller.js';
import { INBOUND_MAIL_QUEUE, InboundMailProcessor, InboundMailScheduler } from './inbound-mail.jobs.js';
import { InboundMailService } from './inbound-mail.service.js';
import { MailboxClient } from './mailbox.client.js';
import { RedisLockStore } from './redis-lock.store.js';

/** Tickets and replies by email: a mailbox per workspace, read over IMAP. */
@Module({
  imports: [BullModule.registerQueue({ name: INBOUND_MAIL_QUEUE }), LocksModule.forRoot(), TicketsModule, UsersModule],
  controllers: [InboundMailController],
  providers: [InboundMailService, MailboxClient, RedisLockStore, InboundMailProcessor, InboundMailScheduler],
})
export class InboundMailModule {}
