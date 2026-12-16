import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';
import type { NotificationEvent } from './notification-events.js';

/** What an email needs besides the event, read when it's sent. */
export interface TicketMailData {
  event: NotificationEvent;
  recipient: { name: string };
  ticket: { number: string; title: string; priority: string; requesterName: string; groupName: string | null; status: string };
  actorName: string | null;
  /** The reply's text, for a reply. */
  comment: string | null;
}

const APP_URL = () => (process.env.APP_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:5173').replace(/\/$/, '');
const when = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const CLOCK = { response: 'first response', resolution: 'resolution' } as const;

/** Subject line and the paragraphs of the email, as plain text. Exported for unit tests. */
export function compose({ event, ticket, actorName, comment }: TicketMailData) {
  const who = actorName ?? 'FlowDesk';
  const tag = `[${ticket.number}]`;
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
    case 'approval_needed':
      return {
        subject: `${tag} Approval needed: ${ticket.title}`,
        lines: [`${ticket.requesterName} needs your approval for this request. Approve or reject it on the request page.`],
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
              `${who} resolved your ticket.`,
              ...(event.note ? [`Resolution: ${event.note}`] : []),
              'If the problem is not fixed, reopen the ticket. Otherwise it closes by itself after 3 days.',
            ],
          };
        case 'closed':
          return {
            subject: `${tag} Closed: ${ticket.title}`,
            lines: [event.actorId ? `${who} closed your ticket.` : 'Your ticket closed after 3 days without a reply since it was resolved.'],
          };
        case 'rejected':
          return {
            subject: `${tag} Rejected: ${ticket.title}`,
            lines: [`${who} rejected your request.`, ...(event.note ? [`Reason: ${event.note}`] : [])],
          };
      }
      break;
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
    const { subject, lines, quote } = { quote: false, ...compose(data) };
    const url = `${APP_URL()}/tickets/${data.ticket.number}`;
    const [first, ...rest] = lines;
    return {
      subject,
      html: html`
        <div style="font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1c2430; max-width: 560px; line-height: 1.5;">
          <p style="font-weight: 600; color: #1f5fbf; margin: 0 0 24px;">FlowDesk</p>
          <p>Hi ${data.recipient.name},</p>
          <p>${first}</p>
          ${rest.map((line) =>
            quote
              ? html`<blockquote style="margin: 0 0 16px; padding: 8px 16px; border-left: 3px solid #9db8e3; color: #4a5562; white-space: pre-wrap;">${line}</blockquote>`
              : html`<p>${line}</p>`,
          )}
          <p style="margin: 24px 0;">
            <a href="${url}" style="background: #1f5fbf; color: #fff; padding: 10px 16px; border-radius: 6px; text-decoration: none;">Open ${data.ticket.number}</a>
          </p>
          <p style="color: #6f7986; font-size: 13px;">${data.ticket.number}: ${data.ticket.title}<br />You get this email because of your part in this ticket.</p>
        </div>
      `,
    };
  }
}
