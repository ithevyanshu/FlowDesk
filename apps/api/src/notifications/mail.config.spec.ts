import { mailOptions, startTlsFor } from './mail.config.js';

describe('mail options', () => {
  it('logs instead of sending when no SMTP server is set', () => {
    expect(mailOptions({}).transport?.constructor.name).toBe('LogMailTransport');
  });

  it('insists on encryption unless told otherwise, but for Mailpit and this machine', () => {
    expect(startTlsFor({ SMTP_URL: 'smtp://smtp.example.com:587', SMTP_STARTTLS: '' })).toBe('required');
    expect(startTlsFor({ SMTP_URL: 'smtp://mailpit:1025', SMTP_STARTTLS: '' })).toBe('opportunistic');
    expect(startTlsFor({ SMTP_URL: 'smtp://localhost:1025' })).toBe('opportunistic');
    expect(startTlsFor({ SMTP_URL: 'smtp://smtp.example.com:587', SMTP_STARTTLS: 'opportunistic' })).toBe('opportunistic');
  });

  it('accepts only the known STARTTLS settings', () => {
    expect(() => mailOptions({ SMTP_URL: 'smtp://mailpit:1025', SMTP_STARTTLS: 'opportunistic' })).not.toThrow();
    expect(() => mailOptions({ SMTP_URL: 'smtp://mailpit:1025', SMTP_STARTTLS: 'sometimes' })).toThrow('SMTP_STARTTLS must be');
  });
});
