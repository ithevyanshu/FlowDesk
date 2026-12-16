import { LogMailTransport, SmtpTransport, type MailModuleOptions } from '@nestjs/mail';

/**
 * MAIL_TRANSPORT=smtp sends through SMTP_URL (Mailpit in development); `log`
 * only logs. The default is smtp when SMTP_URL is set.
 */
export function mailOptions(env: NodeJS.ProcessEnv = process.env): MailModuleOptions {
  const kind = env.MAIL_TRANSPORT ?? (env.SMTP_URL ? 'smtp' : 'log');
  if (kind !== 'smtp' && kind !== 'log') throw new Error(`MAIL_TRANSPORT must be "smtp" or "log" (got "${kind}")`);
  if (kind === 'smtp' && !env.SMTP_URL) throw new Error('SMTP_URL is required when MAIL_TRANSPORT is "smtp"');
  return {
    transport: kind === 'smtp' ? new SmtpTransport({ url: env.SMTP_URL!, pool: true }) : new LogMailTransport(),
    from: env.MAIL_FROM ?? 'FlowDesk <flowdesk@itsm.local>',
  };
}
