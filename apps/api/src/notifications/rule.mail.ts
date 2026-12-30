import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import type { User } from '../users/user.js';
import { appUrl, layout } from './layout.js';

/** Whether someone may still open what a rule told them about, asked of the rules as each email is sent. */
@Injectable()
export class RuleMailSource {
  stillOpen: (person: { id: string; orgId: string; roles: User['roles'] }, told: { ruleId: string | null; recordId: string | null }) => Promise<boolean> = async () => false;
}

export interface RuleMailData {
  recipient: { name: string };
  title: string;
  body: string;
  /** From /. */
  url: string;
}

/** Emails from the rules a workspace's admins wrote. */
@Injectable()
export class RuleMail implements Mailable<RuleMailData> {
  render({ recipient, title, body, url }: RuleMailData) {
    return {
      subject: title,
      html: layout({
        subject: title,
        // A line of the message is a paragraph of the email.
        lines: [title, ...body.split('\n').filter((l) => l.trim())],
        name: recipient.name,
        button: { url: `${appUrl()}${url}`, label: 'Open in FlowDesk' },
        about: 'A notification from your workspace',
        why: 'You get this email because of a notification rule your workspace’s admins set up.',
      }),
    };
  }
}
