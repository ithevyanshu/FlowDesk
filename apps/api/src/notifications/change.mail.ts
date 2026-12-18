import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { appUrl, layout, type EmailContent } from './layout.js';
import type { ChangeEvent } from './notification-events.js';

export interface ChangeMailData {
  event: ChangeEvent;
  recipient: { name: string };
  change: { number: string; title: string; type: string; raisedBy: string; groupName: string | null; window: string | null };
  actorName: string | null;
}

/** Subject line and paragraphs of an email about a change. Exported for unit tests. */
export function composeChange({ event, change, actorName }: ChangeMailData): EmailContent {
  const tag = `[${change.number}]`;
  const when = change.window ? ` It is planned for ${change.window}.` : '';
  switch (event.type) {
    case 'change_approval_needed':
      return {
        subject: `${tag} Approval needed: ${change.title}`,
        lines: [`${change.raisedBy} needs your approval for this ${change.type} change.${when}`, 'Read its plan, then approve or reject it on the change’s page.'],
      };
    case 'change_assigned':
      return event.assigneeId
        ? { subject: `${tag} Assigned to you: ${change.title}`, lines: [`${actorName ?? 'FlowDesk'} assigned this ${change.type} change to you.${when}`] }
        : { subject: `${tag} New change for ${change.groupName ?? 'your group'}: ${change.title}`, lines: [`This ${change.type} change is with ${change.groupName ?? 'your group'}.${when}`] };
    case 'change_decided':
      return event.approved
        ? { subject: `${tag} Approved: ${change.title}`, lines: [`This change is approved and scheduled.${when}`] }
        : {
            subject: `${tag} Rejected: ${change.title}`,
            lines: [`${actorName ?? 'Its board'} rejected this change, so it is back in Assess.`, ...(event.note ? [`Reason: ${event.note}`] : [])],
          };
  }
}

/** Emails about changes: to their board, and to the people carrying them out. */
@Injectable()
export class ChangeMail implements Mailable<ChangeMailData> {
  render(data: ChangeMailData) {
    const content = composeChange(data);
    const { number, title } = data.change;
    return {
      subject: content.subject,
      html: layout({
        ...content,
        name: data.recipient.name,
        button: { url: `${appUrl()}/changes/${number}`, label: `Open ${number}` },
        about: `${number}: ${title}`,
        why: 'You get this email because of your part in this change.',
      }),
    };
  }
}
