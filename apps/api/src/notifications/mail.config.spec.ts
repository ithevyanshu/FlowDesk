import { mailOptions } from './mail.config.js';

describe('mail options', () => {
  it('logs instead of sending when no SMTP server is set', () => {
    expect(mailOptions({}).transport?.constructor.name).toBe('LogMailTransport');
  });

  it('accepts only the known STARTTLS settings', () => {
    expect(() => mailOptions({ SMTP_URL: 'smtp://mailpit:1025', SMTP_STARTTLS: 'opportunistic' })).not.toThrow();
    expect(() => mailOptions({ SMTP_URL: 'smtp://mailpit:1025', SMTP_STARTTLS: 'sometimes' })).toThrow('SMTP_STARTTLS must be');
  });
});
