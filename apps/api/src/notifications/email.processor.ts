import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectDrizzle } from '@nestjs/drizzle';
import { MailError, Mailer, type Mailable } from '@nestjs/mail';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Type } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { activities, approvals, changes, companies, contacts, deals, emailThreads, groups, mailboxes, noticeUpdates, notifications, services, serviceSubscriptions, statusNotices, ticketComments, tickets, users } from '../database/schema.js';
import { ChangeMail } from './change.mail.js';
import { EMAILS_QUEUE, type EmailJob } from './email.jobs.js';
import { FollowUpMail } from './follow-up.mail.js';
import { HrMail, HrMailSource } from './hr.mail.js';
import type { ChangeEvent, FollowUpEvent, HrEvent, ReportEvent, RuleEvent, StatusEvent, TicketEvent } from './notification-events.js';
import { maySignIn } from '../crm/portal-access.js';
import { isCustomer, type User } from '../users/user.js';
import { LINK_DAYS, signApprovalLink } from '../tickets/approval-links.js';
import { appUrl } from './layout.js';
import { ReportMail, ReportMailSource } from './report.mail.js';
import { RuleMail, RuleMailSource } from './rule.mail.js';
import { SentEmailsRepository } from './sent-emails.repository.js';
import { StatusMail } from './status.mail.js';
import { TicketMail } from './ticket.mail.js';

const when = new Intl.DateTimeFormat('en-IN', { timeZone: process.env.REPORT_TIME_ZONE ?? 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

/** Sends the emails, reading names and addresses when it runs, so they are current. */
@Processor(EMAILS_QUEUE, { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly sentEmails: SentEmailsRepository,
    private readonly hr: HrMailSource,
    private readonly rules: RuleMailSource,
    private readonly reports: ReportMailSource,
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
    if (!recipient?.active) return 'nothing to send';
    const mail = 'ticketId' in event ? await this.ticketMail(event, recipient) : 'changeId' in event ? await this.changeMail(event, recipient) : 'noticeId' in event ? await this.statusMail(event, recipient) : 'hrId' in event ? await this.hrMail(event, recipient) : 'notificationId' in event ? await this.ruleMail(event, recipient) : 'reportId' in event ? await this.reportMail(event, recipient) : await this.followUpMail(event, recipient);
    if (!mail) return 'nothing to send';
    // Answers to a ticket's email go to the workspace's support mailbox, when it has one.
    const replyTo = 'ticketId' in event ? await this.db.query.mailboxes.findFirst({ where: and(eq(mailboxes.orgId, recipient.orgId), eq(mailboxes.enabled, true)), columns: { address: true } }) : null;
    return this.sentEmails.sendOnce(key, userId, async () => {
      const { messageId } = await this.mailer.send(mail.mailable as Type<Mailable<unknown>>, {
        to: { name: recipient.name, address: recipient.email },
        data: mail.data,
        ...(replyTo && { replyTo: replyTo.address }),
        // Says a machine wrote it: out-of-office replies, and our own mailbox, leave it alone.
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
        // BullMQ retries the job: one attempt per run.
        retry: false,
        // A resend keeps its Message-ID, so receivers drop the duplicate.
        idempotencyKey: key,
        // Well inside the 5-minute claim.
        signal: AbortSignal.timeout(60_000),
      });
      if (replyTo && 'ticketId' in event) {
        await this.db.insert(emailThreads).values({ orgId: recipient.orgId, messageId, ticketId: event.ticketId }).onConflictDoNothing();
      }
    });
  }

  private async name(id: string | null) {
    return id ? ((await this.db.query.users.findFirst({ where: eq(users.id, id), columns: { name: true } }))?.name ?? null) : null;
  }

  private async groupName(id: string | null) {
    return id ? ((await this.db.query.groups.findFirst({ where: eq(groups.id, id), columns: { name: true } }))?.name ?? null) : null;
  }

  private async changeMail(event: ChangeEvent, recipient: { name: string }) {
    const change = await this.db.query.changes.findFirst({ where: eq(changes.id, event.changeId) });
    if (!change) return null;
    const window = change.plannedStart && change.plannedEnd ? `${when.format(change.plannedStart)} to ${when.format(change.plannedEnd)}` : null;
    const data = {
      event,
      recipient: { name: recipient.name },
      change: {
        number: change.number,
        title: change.title,
        type: change.type,
        raisedBy: (await this.name(change.createdById)) ?? 'Someone',
        groupName: await this.groupName(change.assignedGroupId),
        window,
      },
      actorName: 'actorId' in event ? await this.name(event.actorId) : null,
    };
    return { mailable: ChangeMail, data };
  }

  /** About the services this person asked for; nothing when they stopped asking meanwhile. */
  private async statusMail(event: StatusEvent, recipient: Pick<User, 'id' | 'name' | 'roles'>) {
    const outside = isCustomer(recipient);
    const changed = new Map(((outside ? event.forCustomers : event.changed) ?? []).map((c) => [c.serviceId, c.status]));
    const [notice, update, mine] = await Promise.all([
      this.db.query.statusNotices.findFirst({ where: eq(statusNotices.id, event.noticeId) }),
      this.db.query.noticeUpdates.findFirst({ where: eq(noticeUpdates.id, event.updateId) }),
      this.db
        .select({ id: services.id, name: services.name })
        .from(services)
        .innerJoin(serviceSubscriptions, and(eq(serviceSubscriptions.serviceId, services.id), eq(serviceSubscriptions.userId, recipient.id)))
        .where(and(inArray(services.id, [...changed.keys()]), outside ? eq(services.visibility, 'customers') : undefined)),
    ]);
    if (!notice || !update || !mine.length) return null;
    // Still for customers, and still a customer who can sign in, now that it's being sent.
    if (outside && (notice.visibility !== 'customers' || !(await maySignIn(this.db, recipient)))) return null;
    const data = {
      recipient: { name: recipient.name },
      notice: { title: notice.title },
      services: mine.map((s) => ({ name: s.name, status: changed.get(s.id)! })),
      message: update.body,
    };
    return { mailable: StatusMail, data };
  }

  private async hrMail(event: HrEvent, recipient: Pick<User, 'id' | 'name' | 'orgId'>) {
    const content = await this.hr.compose(event, recipient);
    return content && { mailable: HrMail, data: { recipient: { name: recipient.name }, content } };
  }

  /** What a rule had to tell them; nothing when it was deleted meanwhile (a contact was erased), or for a customer who can't sign in any more. */
  private async ruleMail(event: RuleEvent, recipient: Pick<User, 'id' | 'orgId' | 'name' | 'roles'>) {
    const told = await this.db.query.notifications.findFirst({ where: and(eq(notifications.id, event.notificationId), eq(notifications.userId, recipient.id)) });
    if (!told || !(await maySignIn(this.db, recipient))) return null;
    // An email can wait in the queue: whoever lost the record meanwhile doesn't get it.
    if (!(await this.rules.stillOpen(recipient, told))) return null;
    return { mailable: RuleMail, data: { recipient: { name: recipient.name }, title: told.title, body: told.body, url: told.url } };
  }

  /** The report as this person may see it now; nothing when it isn't theirs to open any more. */
  private async reportMail(event: ReportEvent, recipient: Pick<User, 'id' | 'orgId' | 'name' | 'roles'>) {
    const content = await this.reports.compose(event.reportId, recipient);
    return content && { mailable: ReportMail, data: { recipient: { name: recipient.name }, content } };
  }

  /** The follow-ups that are still theirs and still to do; nothing when there are none left. */
  private async followUpMail(event: FollowUpEvent, recipient: { id: string; name: string }) {
    const due = await this.db
      .select({ kind: activities.kind, title: activities.title, dueDate: activities.dueDate, about: sql<string>`coalesce(${deals.number} || ' ' || ${deals.title}, ${companies.name}, ${contacts.name})` })
      .from(activities)
      .leftJoin(deals, eq(deals.id, activities.dealId))
      .leftJoin(companies, eq(companies.id, activities.companyId))
      .leftJoin(contacts, eq(contacts.id, activities.contactId))
      .where(and(inArray(activities.id, event.activityIds), eq(activities.ownerId, recipient.id), isNull(activities.doneOn), isNull(contacts.erasedAt)))
      .orderBy(asc(activities.dueDate), asc(activities.createdAt));
    if (!due.length) return null;
    return { mailable: FollowUpMail, data: { recipient: { name: recipient.name }, due } };
  }

  /** The Approve and Reject buttons for whoever's step it is. */
  private async approvalLinks({ ticketId, approverId }: { ticketId: string; approverId: string }) {
    const step = await this.db.query.approvals.findFirst({
      where: and(eq(approvals.ticketId, ticketId), eq(approvals.approverId, approverId), eq(approvals.state, 'pending')),
      orderBy: asc(approvals.step),
    });
    if (!step) return null;
    const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
    const url = (decision: 'approve' | 'reject') => signApprovalLink({ approvalId: step.id, approverId, decision, expiresAt });
    const [approve, reject] = [url('approve'), url('reject')];
    return approve && reject ? { approve: `${appUrl()}/approval/${approve}`, reject: `${appUrl()}/approval/${reject}` } : null;
  }

  private async ticketMail(event: TicketEvent, recipient: Pick<User, 'id' | 'name' | 'roles'>) {
    const ticket = await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.ticketId) });
    if (!ticket) return null;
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
        requesterName: (await this.name(ticket.requesterId)) ?? 'the requester',
        // Which queue it's in is the desk's business.
        groupName: isCustomer(recipient) ? null : await this.groupName(ticket.assignedGroupId),
      },
      actorName: 'actorId' in event ? await this.name(event.actorId) : null,
      comment,
      duplicate:
        event.type === 'merged'
          ? ((await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.duplicateId), columns: { number: true } }))?.number ?? null)
          : null,
      approval: event.type === 'approval_needed' ? await this.approvalLinks(event) : null,
      affected: event.type === 'cancelled' ? !event.workingIds.includes(recipient.id) : event.type === 'status' && recipient.id !== ticket.requesterId,
    };
    return { mailable: TicketMail, data };
  }
}
