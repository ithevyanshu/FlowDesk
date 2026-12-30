import { LogMailTransport, SmtpTransport, type MailModuleOptions } from '@nestjs/mail';

/**
 * MAIL_TRANSPORT=smtp sends through SMTP_URL (Mailpit in development); `log`
 * only logs. The default is smtp when SMTP_URL is set.
 *
 * SMTP_STARTTLS: `required`, `opportunistic` or `never`. Left out or empty it's `required`,
 * but for a server on this machine and the pilot's Mailpit container, which offers no TLS.
 * Relax it only for a relay on a trusted network.
 */
export function startTlsFor(env: NodeJS.ProcessEnv): 'required' | 'opportunistic' | 'never' {
  const asked = env.SMTP_STARTTLS;
  if (!asked) return ['mailpit', 'localhost', '127.0.0.1', '[::1]'].includes(new URL(env.SMTP_URL!).hostname) ? 'opportunistic' : 'required';
  if (asked !== 'required' && asked !== 'opportunistic' && asked !== 'never') throw new Error(`SMTP_STARTTLS must be "required", "opportunistic" or "never" (got "${asked}")`);
  return asked;
}

/** How FlowDesk sends its emails. */
export function mailOptions(env: NodeJS.ProcessEnv = process.env): MailModuleOptions {
  const kind = env.MAIL_TRANSPORT ?? (env.SMTP_URL ? 'smtp' : 'log');
  if (kind !== 'smtp' && kind !== 'log') throw new Error(`MAIL_TRANSPORT must be "smtp" or "log" (got "${kind}")`);
  if (kind === 'smtp' && !env.SMTP_URL) throw new Error('SMTP_URL is required when MAIL_TRANSPORT is "smtp"');
  return {
    transport: kind === 'smtp' ? new SmtpTransport({ url: env.SMTP_URL!, pool: true, startTls: startTlsFor(env) }) : new LogMailTransport(),
    from: env.MAIL_FROM ?? 'FlowDesk <flowdesk@itsm.local>',
  };
}
