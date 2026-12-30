import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import type { User } from '../users/user.js';
import { appUrl, layout, type EmailContent } from './layout.js';

export interface ReportMailContent extends EmailContent {
  /** From /. */
  path: string;
}

/** What a report shows one person, asked of the reports as each email is sent. Null: it isn't theirs to open any more. */
@Injectable()
export class ReportMailSource {
  compose: (reportId: string, person: Pick<User, 'id' | 'orgId' | 'name' | 'roles'>) => Promise<ReportMailContent | null> = async () => null;
}

@Injectable()
export class ReportMail implements Mailable<{ recipient: { name: string }; content: ReportMailContent }> {
  render({ recipient, content }: { recipient: { name: string }; content: ReportMailContent }) {
    return {
      subject: content.subject,
      html: layout({
        ...content,
        name: recipient.name,
        button: { url: `${appUrl()}${content.path}`, label: 'Open the report' },
        about: 'It holds what you can see in FlowDesk, so someone else’s copy may differ.',
        why: 'You get this email because the report is sent to you. You can stop it on the report’s page.',
      }),
    };
  }
}
