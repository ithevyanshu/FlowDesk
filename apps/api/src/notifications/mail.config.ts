import { LogMailTransport, SmtpTransport, type MailModuleOptions } from '@nestjs/mail';

/**
 * MAIL_TRANSPORT=smtp sends through SMTP_URL (Mailpit in development); `log`
 * only logs. The default is smtp when SMTP_URL is set.
 *
 * SMTP_STARTTLS: `required` (the library's default for any host but localhost),
 * `opportunistic` or `never`. Relax it only for a relay on a trusted network, such as
 * the pilot's Mailpit container, which offers no TLS.
 */
export function mailOptions(env: NodeJS.ProcessEnv = process.env): MailModuleOptions {
  const kind = env.MAIL_TRANSPORT ?? (env.SMTP_URL ? 'smtp' : 'log');
  if (kind !== 'smtp' && kind !== 'log') throw new Error(`MAIL_TRANSPORT must be "smtp" or "log" (got "${kind}")`);
  if (kind === 'smtp' && !env.SMTP_URL) throw new Error('SMTP_URL is required when MAIL_TRANSPORT is "smtp"');
  const startTls = env.SMTP_STARTTLS;
  if (startTls !== undefined && !['required', 'opportunistic', 'never'].includes(startTls)) {
    throw new Error(`SMTP_STARTTLS must be "required", "opportunistic" or "never" (got "${startTls}")`);
  }
  return {
    transport: kind === 'smtp' ? new SmtpTransport({ url: env.SMTP_URL!, pool: true, ...(startTls ? { startTls: startTls as 'required' | 'opportunistic' | 'never' } : {}) }) : new LogMailTransport(),
    from: env.MAIL_FROM ?? 'FlowDesk <flowdesk@itsm.local>',
  };
}
