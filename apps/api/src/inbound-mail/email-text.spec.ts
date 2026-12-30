import { simpleParser } from 'mailparser';
import { answers, ignoreReason, numberIn, ownText, plainSubject, senderCheck } from './email-text.js';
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

describe('senderCheck', () => {
  const check = async (results: string[], server: string | null = 'mx.corp.example', from = 'boss@corp.example') =>
    senderCheck(await parse([...results.map((r) => `Authentication-Results: ${r}`), `From: ${from}`]), server);

  it.each([
    ['DMARC', 'mx.corp.example; spf=fail; dmarc=pass (p=REJECT sp=REJECT) header.from=corp.example'],
    ['DKIM of the same domain', 'mx.corp.example; dkim=pass header.i=@corp.example header.s=s1'],
    ['DKIM of a parent domain', 'MX.corp.example 1; dkim=fail header.d=x.example; dkim=pass header.d=example.org', 'a@mail.example.org'],
    ['SPF of the same domain', 'mx.corp.example; spf=pass (sender is allowed) smtp.mailfrom=bounce@corp.example'],
  ])('believes %s', async (_, line, from?: string) => expect(await check([line], 'mx.corp.example', from)).toEqual({ ok: true, server: 'mx.corp.example' }));

  it.each([
    ['nothing at all', []],
    ['another domain’s DKIM', ['mx.corp.example; dkim=pass header.d=evil.example']],
    ['another domain’s SPF', ['mx.corp.example; spf=pass smtp.mailfrom=me@evil.example']],
    ['a domain that only ends the same', ['mx.corp.example; dkim=pass header.d=notcorp.example']],
    ['a top-level domain', ['mx.corp.example; dkim=pass header.d=example']],
    ['no result', ['mx.corp.example; none']],
    ['a pass in a comment', ['mx.corp.example; spf=fail (dmarc=pass; \\) dkim=pass header.d=corp.example) smtp.mailfrom=x@evil.example']],
    ['a pass in quotes', ['mx.corp.example; spf=fail smtp.mailfrom="x; dmarc=pass header.from=corp.example"@evil.example']],
    ['quotes that open in one comment and close in the next', ['mx.corp.example; spf=fail (a") x (b" \\) ; dmarc=pass ) smtp.mailfrom=x@evil.example']],
    ['results the sender wrote under another name', ['evil.example; dmarc=pass header.from=corp.example']],
    ['results the sender wrote under our name, below the real ones', ['mx.corp.example; dmarc=none', 'mx.corp.example; dmarc=pass header.from=corp.example']],
  ])('is not taken in by %s', async (_, lines) => expect((await check(lines)).ok).toBe(false));

  it('believes nobody until a server is named, and says which one checked', async () => {
    expect(await check(['mx.google.com; dmarc=pass header.from=corp.example'], null)).toEqual({ ok: false, server: 'mx.google.com' });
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
