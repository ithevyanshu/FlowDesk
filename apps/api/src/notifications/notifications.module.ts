import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ChangeMail } from './change.mail.js';
import { EMAILS_QUEUE, EmailJobs } from './email.jobs.js';
import { EmailProcessor } from './email.processor.js';
import { FollowUpMail } from './follow-up.mail.js';
import { HrMail, HrMailSource } from './hr.mail.js';
import { NotificationHandler } from './notification.handler.js';
import { NotificationsService } from './notifications.service.js';
import { Recipients } from './recipients.js';
import { ReportMail, ReportMailSource } from './report.mail.js';
import { RuleMail, RuleMailSource } from './rule.mail.js';
import { SentEmailsRepository } from './sent-emails.repository.js';
import { StatusMail } from './status.mail.js';
import { TicketMail } from './ticket.mail.js';

/** Ticket emails: recorded with each change (outbox), queued per recipient, sent by a worker. */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: EMAILS_QUEUE })],
  providers: [
    NotificationsService,
    NotificationHandler,
    Recipients,
    EmailJobs,
    SentEmailsRepository,
    TicketMail,
    ChangeMail,
    StatusMail,
    FollowUpMail,
    HrMail,
    RuleMail,
    ReportMail,
    ReportMailSource,
    HrMailSource,
    RuleMailSource,
    // MAIL_WORKER=off: this process queues emails and leaves sending them to others.
    ...(process.env.MAIL_WORKER === 'off' ? [] : [EmailProcessor]),
  ],
  exports: [NotificationsService, HrMailSource, RuleMailSource, ReportMailSource],
})
export class NotificationsModule {}
