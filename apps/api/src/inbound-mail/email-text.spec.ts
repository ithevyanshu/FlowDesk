import { simpleParser } from 'mailparser';
import { answers, ignoreReason, numberIn, ownText, plainSubject } from './email-text.js';
import { isPrivateAddress } from './mailbox.client.js';

const parse = (headers: string[], body = 'Hello') => simpleParser([...headers, '', body].join('\r\n'));

describe('ownText', () => {
  it.each([
    ['Gmail', 'Still broken.\n\nOn Fri, 18 Dec 2026 at 19:05, FlowDesk <desk@example.com> wrote:\n\n> Hi Asha,\n> Arun wrote:\n'],
    ['Gmail, wrapped', 'Still broken.\n\nOn Fri, 18 Dec 2026 at 19:05, FlowDesk\n<desk@example.com> wrote:\n> Hi'],
    ['Outlook', 'Still broken.\n\nFrom: FlowDesk <desk@example.com>\nSent: 18 December 2026 19:05\nTo: Asha\nSubject: [INC0001001] New reply\n\nHi Asha'],
    ['Outlook on the web', 'Still broken.\n________________________________\nFrom: FlowDesk\nSent: Friday'],
    ['old Outlook', 'Still broken.\n\n-----Original Message-----\nFrom: FlowDesk'],
    ['a signature', 'Still broken.\n\n-- \nAsha Rao\nFinance'],
    ['a phone', 'Still broken.\n\nSent from my iPhone\n\nOn 18 Dec 2026, at 19:05, FlowDesk <d@example.com> wrote:\n> Hi'],
    ['German', 'Still broken.\n\nAm Fr., 18. Dez. 2026 um 19:05 Uhr schrieb FlowDesk <d@example.com>:\n> Hi'],
  ])('keeps only what was written in a reply from %s', (_, text) => {
    expect(ownText(text.replace(/\n/g, '\r\n'), { reply: true })).toBe('Still broken.');
  });

  it('drops quoted lines and keeps the answers between them', () => {
    expect(ownText('> Which printer?\nThe one on floor 2.\n> Since when?\nMonday.', { reply: true })).toBe('The one on floor 2.\nMonday.');
  });

  it('leaves ordinary sentences alone', () => {
    const text = 'On Monday the printer stopped.\nFrom: what I can see it has no paper.\nAsha wrote to you about it: nothing yet.\n\n- one\n-- two';
    expect(ownText(text, { reply: true })).toBe(text);
  });

  it('keeps a forwarded message in a new ticket, without the signature at the end', () => {
    const forwarded = 'See below.\n\n-- \nAsha\n\n---------- Forwarded message ---------\nFrom: Bank <b@example.com>\nSubject: Card\n\nYour card is blocked.';
    expect(ownText(forwarded, { reply: false })).toBe(forwarded.replace('-- \n', '--\n'));
    expect(ownText('No paper.\n\n-- \nAsha', { reply: false })).toBe('No paper.');
  });
});

describe('subjects', () => {
  it('finds the number only as our emails write it', () => {
    expect(numberIn('Re: [INC0001234] New reply: VPN')).toBe('INC0001234');
    expect(numberIn('RE: [req0001002] x')).toBe('REQ0001002');
    expect(numberIn('Same as INC0001234')).toBeNull();
    expect(numberIn(undefined)).toBeNull();
  });
  it('drops Re: and Fwd:', () => {
    expect(plainSubject('Re: FW: AW:  Printer:  jam ')).toBe('Printer: jam');
    expect(plainSubject('Regarding the printer')).toBe('Regarding the printer');
  });
});

describe('ignoreReason', () => {
  const from = 'From: Asha <asha@example.com>';
  it('handles a person’s email', async () => {
    expect(ignoreReason(await parse([from, 'Auto-Submitted: no', 'Authentication-Results: mx.example.com; spf=pass; dmarc=pass']), [])).toBeNull();
  });
  it.each([
    [['Auto-Submitted: auto-replied']],
    [['Auto-Submitted: auto-generated (rejected)']],
    [['Precedence: bulk']],
    [['Precedence: auto_reply']],
    [['List-Id: <news.example.com>']],
    [['X-Autoreply: yes']],
    [['Return-Path: <>']],
    [['Content-Type: multipart/report; report-type=delivery-status; boundary=x']],
    [['Authentication-Results: mx.example.com; spf=fail; dmarc=fail (p=reject)']],
  ])('ignores %j', async (headers) => {
    expect(ignoreReason(await parse([from, ...headers]), [])).toEqual(expect.any(String));
  });
  it('believes only the last server’s check of the sender', async () => {
    const headers = ['Authentication-Results: mx.example.com; dmarc=fail', 'Authentication-Results: forged.example.com; dmarc=pass', from];
    expect(ignoreReason(await parse(headers), [])).toMatch(/DMARC/);
  });
  it('ignores bounces, our own address and several senders', async () => {
    expect(ignoreReason(await parse(['From: MAILER-DAEMON@example.com']), [])).toMatch(/Bounce/);
    expect(ignoreReason(await parse(['From: Help@Example.com']), ['help@example.com'])).toMatch(/itself/);
    expect(ignoreReason(await parse(['From: a@example.com, b@example.com']), [])).toMatch(/sender/);
    expect(ignoreReason(await parse(['Subject: x']), [])).toMatch(/sender/);
  });
});

it('lists the messages an email answers, the nearest first', async () => {
  const mail = await parse(['From: a@example.com', 'In-Reply-To: <3@x>', 'References: <1@x> <2@x> <3@x>']);
  expect(answers(mail)).toEqual(['<3@x>', '<2@x>', '<1@x>']);
});

it('tells private addresses from public ones', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(a), a).toBe(true);
  for (const a of ['8.8.8.8', '172.32.0.1', '2001:4860:4860::8888']) expect(isPrivateAddress(a), a).toBe(false);
});
