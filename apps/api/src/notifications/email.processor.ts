import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectDrizzle } from '@nestjs/drizzle';
import { MailError, Mailer } from '@nestjs/mail';
import { UnrecoverableError, type Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { groups, ticketComments, tickets, users } from '../database/schema.js';
import { EMAILS_QUEUE, type EmailJob } from './email.jobs.js';
import { SentEmailsRepository } from './sent-emails.repository.js';
import { TicketMail } from './ticket.mail.js';

/** Sends the emails, reading names and addresses when it runs, so they are current. */
@Processor(EMAILS_QUEUE, { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly sentEmails: SentEmailsRepository,
  ) {
    super();
  }

  async process(job: Job<EmailJob>) {
    try {
      return await this.send(job.data);
    } catch (error) {
      // A refused address won't be accepted on the next attempt either.
      if (error instanceof MailError && error.permanent) throw new UnrecoverableError(error.message);
      throw error;
    }
  }

  private async send({ key, userId, event }: EmailJob) {
    const recipient = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    const ticket = await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.ticketId) });
    if (!recipient?.active || !ticket) return 'nothing to send';
    const name = async (id: string | null) =>
      id ? ((await this.db.query.users.findFirst({ where: eq(users.id, id), columns: { name: true } }))?.name ?? null) : null;
    const group = ticket.assignedGroupId
      ? await this.db.query.groups.findFirst({ where: eq(groups.id, ticket.assignedGroupId), columns: { name: true } })
      : undefined;
    const comment =
      event.type === 'reply'
        ? ((await this.db.query.ticketComments.findFirst({ where: eq(ticketComments.id, event.commentId) }))?.body ?? null)
        : null;
    const data = {
      event,
      recipient: { name: recipient.name },
      ticket: {
        number: ticket.number,
        title: ticket.title,
        priority: ticket.priority,
        status: ticket.status,
        requesterName: (await name(ticket.requesterId)) ?? 'the requester',
        groupName: group?.name ?? null,
      },
      actorName: 'actorId' in event ? await name(event.actorId) : null,
      comment,
    };
    return this.sentEmails.sendOnce(key, userId, () =>
      this.mailer.send(TicketMail, {
        to: { name: recipient.name, address: recipient.email },
        data,
        // BullMQ retries the job: one attempt per run.
        retry: false,
        // A resend keeps its Message-ID, so receivers drop the duplicate.
        idempotencyKey: key,
        // Well inside the 5-minute claim.
        signal: AbortSignal.timeout(60_000),
      }),
    );
  }
}
