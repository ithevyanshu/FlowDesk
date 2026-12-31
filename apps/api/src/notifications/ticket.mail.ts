import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { appUrl, layout, type EmailContent } from './layout.js';
import type { TicketEvent } from './notification-events.js';

/** What an email needs besides the event, read when it's sent. */
export interface TicketMailData {
  event: TicketEvent;
  recipient: { name: string };
  ticket: { number: string; title: string; priority: string; requesterName: string; groupName: string | null; status: string };
  actorName: string | null;
  /** The reply's text, for a reply. */
  comment: string | null;
  /** The number of the duplicate, for a merge. */
  duplicate?: string | null;
  /** Where an approver decides without signing in; none when the server can't sign links. */
  approval?: { approve: string; reject: string } | null;
  /** Sent to someone the ticket affects, not to whoever raised it. */
  affected?: boolean;
}

const when = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const CLOCK = { response: 'first response', resolution: 'resolution' } as const;

/** Subject line and the paragraphs of the email, as plain text. Exported for unit tests. */
export function compose({ event, ticket, actorName, comment, duplicate, approval, affected }: TicketMailData): EmailContent {
  const who = actorName ?? 'FlowDesk';
  const tag = `[${ticket.number}]`;
  const your = affected ? 'a ticket that affects you' : 'your ticket';
  switch (event.type) {
    case 'created':
      return {
        subject: `${tag} We've received your ticket: ${ticket.title}`,
        lines: [
          ticket.status === 'pending_approval'
            ? 'Your request has been logged and is waiting for approval. We will email you when it is decided.'
            : ticket.groupName
              ? `Your ticket has been logged and is with ${ticket.groupName}.`
              : 'Your ticket has been logged, and the service desk will pick it up shortly.',
        ],
      };
    case 'assigned':
      return event.assigneeId
        ? {
            subject: `${tag} Assigned to you: ${ticket.title}`,
            lines: [`${who} assigned this ${ticket.priority} ticket to you. It was raised by ${ticket.requesterName}.`],
          }
        : {
            subject: `${tag} New in ${ticket.groupName ?? 'your'} queue: ${ticket.title}`,
            lines: [`A ${ticket.priority} ticket from ${ticket.requesterName} is waiting in ${ticket.groupName ?? 'your group'}'s queue.`],
          };
    case 'unrouted':
      return {
        subject: `${tag} To sort: ${ticket.title}`,
        lines: [`A ${ticket.priority} ticket from ${ticket.requesterName} has no group yet. Give it a category or a group, so someone picks it up.`],
      };
    case 'approval_needed':
      return {
        subject: `${tag} Approval needed: ${ticket.title}`,
        lines: approval
          ? [
              `${ticket.requesterName} needs your approval for this request.`,
              'Either button opens a page that shows the request and asks you to confirm, with no sign-in. They work once, for 7 days. Whoever has them decides in your name, so don’t forward this email.',
            ]
          : [`${ticket.requesterName} needs your approval for this request. Approve or reject it on the request page.`],
        ...(approval && {
          actions: [
            { url: approval.approve, label: 'Approve' },
            { url: approval.reject, label: 'Reject', quiet: true },
          ],
        }),
      };
    case 'reply':
      return {
        subject: `${tag} New reply: ${ticket.title}`,
        lines: [`${who} wrote:`, comment ?? ''],
        quote: true,
      };
    case 'status':
      switch (event.to) {
        case 'approved':
          return { subject: `${tag} Approved: ${ticket.title}`, lines: ['Your request has been approved and is on its way to the team that fulfils it.'] };
        case 'resolved':
          return {
            subject: `${tag} Resolved: ${ticket.title}`,
            lines: [
              `${who} resolved ${your}.`,
              ...(event.note ? [`Resolution: ${event.note}`] : []),
              affected ? 'If the problem is not fixed, reply on the ticket within 3 days.' : 'If the problem is not fixed, reopen the ticket. Otherwise it closes by itself after 3 days.',
            ],
          };
        case 'closed':
          return {
            subject: `${tag} Closed: ${ticket.title}`,
            lines: [event.actorId ? `${who} closed ${your}.` : `${affected ? 'A ticket that affects you' : 'Your ticket'} closed after 3 days without a reply since it was resolved.`],
          };
        case 'rejected':
          return {
            subject: `${tag} Rejected: ${ticket.title}`,
            lines: [`${who} rejected your request.`, ...(event.note ? [`Reason: ${event.note}`] : [])],
          };
      }
      break;
    case 'cancelled':
      return {
        subject: `${tag} Cancelled: ${ticket.title}`,
        lines: [
          affected ? `${who} cancelled a ticket that affects you. If you still need help, raise a ticket of your own.` : `${who} cancelled this ticket, so there’s nothing left for you to do on it.`,
          ...(event.reason ? [`Reason: ${event.reason}`] : []),
        ],
      };
    case 'merged':
      return {
        subject: `${tag} Your ticket ${duplicate ?? ''} continues here: ${ticket.title}`,
        lines: [
          `${who} found that ${duplicate ?? 'your ticket'} is about the same thing as ${ticket.number}, so the two are now handled together.`,
          `${duplicate ?? 'Your ticket'} is closed. Your messages were copied to ${ticket.number}: follow it and reply there.`,
        ],
      };
    case 'sla': {
      const due = when.format(new Date(event.dueAt));
      return event.level === 'warning'
        ? {
            subject: `${tag} At risk: ${CLOCK[event.clock]} due ${due}`,
            lines: [`This ${ticket.priority} ticket in ${ticket.groupName ?? 'your group'} has used 80% of its ${CLOCK[event.clock]} target, due ${due}.`],
          }
        : {
            subject: `${tag} SLA breached: ${CLOCK[event.clock]}`,
            lines: [`This ${ticket.priority} ticket in ${ticket.groupName ?? 'your group'} missed its ${CLOCK[event.clock]} target, due ${due}.`],
          };
    }
  }
}

/** Every FlowDesk email: the event in a sentence or two, and a link to the ticket. */
@Injectable()
export class TicketMail implements Mailable<TicketMailData> {
  render(data: TicketMailData) {
    const content = compose(data);
    const { number, title } = data.ticket;
    return {
      subject: content.subject,
      html: layout({
        ...content,
        name: data.recipient.name,
        button: { url: `${appUrl()}/tickets/${number}`, label: `Open ${number}` },
        about: `${number}: ${title}`,
        why: 'You get this email because of your part in this ticket.',
      }),
    };
  }
}
