import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { layout } from '../notifications/layout.js';

export interface AccountMailData {
  name: string;
  subject: string;
  lines: string[];
  button: { url: string; label: string };
}

/**
 * Emails about an account itself: choosing a password, starting a workspace. Sent straight away and
 * never through the queue, which keeps what it sends for a while: these have a way in inside them.
 */
@Injectable()
export class AccountMail implements Mailable<AccountMailData> {
  render({ name, subject, lines, button }: AccountMailData) {
    return {
      subject,
      html: layout({ subject, name, lines, button, about: 'About your FlowDesk account', why: 'If you didn’t expect this email, ignore it: nothing changes.' }),
    };
  }
}
