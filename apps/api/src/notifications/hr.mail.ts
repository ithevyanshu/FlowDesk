import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { appUrl, layout, type EmailContent } from './layout.js';
import type { HrEvent } from './notification-events.js';

export interface HrMailContent extends EmailContent {
  /** Where the button goes in the web app, from /. */
  path: string;
  button: string;
}
type Compose = (event: HrEvent, recipient: { id: string; orgId: string }) => Promise<HrMailContent | null>;

/** What HR's emails say, asked of the HR module as each is sent. Null: there's nothing to say any more. */
@Injectable()
export class HrMailSource {
  compose: Compose = async () => null;
}

@Injectable()
export class HrMail implements Mailable<{ recipient: { name: string }; content: HrMailContent }> {
  render({ recipient, content }: { recipient: { name: string }; content: HrMailContent }) {
    return {
      subject: content.subject,
      html: layout({ ...content, name: recipient.name, button: { url: `${appUrl()}${content.path}`, label: content.button }, about: 'From HR', why: 'You get this email because it’s about you, or yours to do.' }),
    };
  }
}
