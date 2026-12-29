import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import type { ActivityKind } from '../database/schema.js';
import { appUrl, layout, type EmailContent } from './layout.js';

export interface FollowUpMailData {
  recipient: { name: string };
  /** Soonest due first. */
  due: { kind: ActivityKind; title: string; dueDate: string | null; about: string }[];
}

const KIND: Record<ActivityKind, string> = { call: 'Call', meeting: 'Meeting', email: 'Email', note: 'Note', task: 'Task' };
const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' });
/** The rest are on the page the button opens. */
const SHOWN = 15;

/** Subject line and paragraphs of a reminder. Exported for unit tests. */
export function composeFollowUps({ due }: Pick<FollowUpMailData, 'due'>): EmailContent {
  const line = (a: FollowUpMailData['due'][number]) => `${KIND[a.kind]}: ${a.title}, for ${a.about}${a.dueDate ? ` (due ${day.format(new Date(`${a.dueDate}T00:00:00Z`))})` : ''}`;
  const rest = due.length - SHOWN;
  return {
    subject: due.length === 1 ? `Follow-up due: ${due[0].title}` : `${due.length} follow-ups due`,
    lines: [due.length === 1 ? 'This follow-up is due:' : `These ${due.length} follow-ups are due:`, ...due.slice(0, SHOWN).map(line), ...(rest > 0 ? [`And ${rest} more.`] : [])],
  };
}

/** Tells someone what they have to do for customers. */
@Injectable()
export class FollowUpMail implements Mailable<FollowUpMailData> {
  render(data: FollowUpMailData) {
    const content = composeFollowUps(data);
    return {
      subject: content.subject,
      html: layout({
        ...content,
        name: data.recipient.name,
        button: { url: `${appUrl()}/crm/follow-ups`, label: 'Open your follow-ups' },
        about: 'Follow-ups on customers',
        why: 'You get this email because these are yours to do. Each is sent once, on the day it’s due.',
      }),
    };
  }
}
