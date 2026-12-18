import { Injectable } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import type { ServiceStatus } from '../database/schema.js';
import { appUrl, layout, type EmailContent } from './layout.js';

export interface StatusMailData {
  recipient: { name: string };
  notice: { title: string };
  /** The recipient's services whose status changed. */
  services: { name: string; status: ServiceStatus }[];
  message: string;
}

const SENTENCE: Record<ServiceStatus, (name: string) => string> = {
  operational: (name) => `${name} is working again.`,
  degraded: (name) => `${name} is degraded.`,
  partial_outage: (name) => `${name} has a partial outage.`,
  major_outage: (name) => `${name} has a major outage.`,
};

/** Subject line and paragraphs of an email about a service. Exported for unit tests. */
export function composeStatus({ notice, services, message }: StatusMailData): EmailContent {
  const over = services.every((s) => s.status === 'operational');
  return {
    subject: `${over ? 'Working again' : 'Service status'}: ${notice.title}`,
    lines: [services.map((s) => SENTENCE[s.status](s.name)).join(' '), message],
    quote: true,
  };
}

/** Emails to people who asked to hear about a service. */
@Injectable()
export class StatusMail implements Mailable<StatusMailData> {
  render(data: StatusMailData) {
    const content = composeStatus(data);
    return {
      subject: content.subject,
      html: layout({
        ...content,
        name: data.recipient.name,
        button: { url: `${appUrl()}/portal/status`, label: 'Open the status page' },
        about: data.notice.title,
        why: 'You get this email because you asked to hear about this service. You can stop it on the status page.',
      }),
    };
  }
}
