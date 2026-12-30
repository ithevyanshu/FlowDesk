import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { InMemoryDisk } from '@nestjs/storage';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { InboundMailService } from '../src/inbound-mail/inbound-mail.service.js';
import { MailboxClient, MailboxError, type MailboxSettings, type OpenMailbox } from '../src/inbound-mail/mailbox.client.js';
import { createApp, createUser, deliverEmails, mailbox, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

/** A folder in memory, with IMAP's UIDs. */
class FakeMailbox extends MailboxClient {
  uidValidity = '1';
  messages: { uid: number; receivedAt: Date; source: Buffer; seen: boolean }[] = [];
  down: string | null = null;
  settings?: MailboxSettings;
  private next = 100;

  override async open<T>(settings: MailboxSettings, work: (box: OpenMailbox) => Promise<T>) {
    this.settings = settings;
    if (this.down) throw new MailboxError(this.down);
    const { messages } = this;
    return work({
      uidValidity: this.uidValidity,
      uidNext: this.next,
      async *after(uid, limit) {
        yield* messages.filter((m) => m.uid > uid).slice(0, limit);
      },
      seen: async (uid) => void (messages.find((m) => m.uid === uid)!.seen = true),
    });
  }

  put(source: string) {
    this.messages.push({ uid: this.next++, receivedAt: new Date(), source: Buffer.from(source.replace(/\r?\n/g, '\r\n')), seen: false });
  }
}

describe('Tickets by email (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let colleague: TestUser;
  let agent: TestUser;
  const box = new FakeMailbox();
  const disk = new InMemoryDisk();
  const support = `help-${randomUUID().slice(0, 8)}@example.com`;
  const http = () => request(app.getHttpServer());
  const settings = (over: object = {}) => ({
    enabled: true,
    address: support,
    host: 'imap.example.com',
    port: 993,
    security: 'tls',
    username: 'flowdesk-mailbox',
    password: 'mailbox-password',
    folder: 'INBOX',
    unknownSenders: 'ignore',
    authServer: 'mx.example.com',
    ...over,
  });
  const save = (over: object = {}) => http().put('/api/inbound-mail').set('Cookie', admin).send(settings(over));
  const get = async (path: string, cookie = admin) => (await http().get(`/api/${path}`).set('Cookie', cookie).expect(200)).body;

  /** An email in the mailbox, then a check of it; answers what became of it. */
  const receive = async (from: string, { subject = 'Printer is jammed', text = 'It says PC LOAD LETTER.', headers = [] as string[], checked = 'mx.example.com; dmarc=pass', id = `<${randomUUID()}@client.example>`, raw = '' } = {}) => {
    box.put([`Authentication-Results: ${checked}`, `Message-ID: ${id}`, `From: Someone <${from}>`, `To: ${support}`, `Subject: ${subject}`, ...headers, ...(raw ? [raw] : ['Content-Type: text/plain; charset=utf-8', '', text])].join('\n'));
    const { body } = await http().post('/api/inbound-mail/check').set('Cookie', admin).expect(200);
    expect(body.mailbox.lastError).toBeNull();
    return body.emails[0] as { id: string; outcome: string; note: string | null; from: string; ticket: { id: string; number: string } | null };
  };
  const withFiles = (text: string, files: [name: string, content: Buffer][]) =>
    [
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary=b1',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      text,
      ...files.flatMap(([name, content]) => ['--b1', 'Content-Type: application/octet-stream', `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', content.toString('base64')]),
      '--b1--',
    ].join('\n');

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(disk, (b) => b.overrideProvider(MailboxClient).useValue(box));
    const db = app.get<Db>(getDrizzleToken());
    await db.execute(sql`delete from nest_outbox.messages`);
    await db.execute(sql`delete from mailboxes`);
    await db.execute(sql`delete from inbound_emails`);
    admin = await signInAdmin(app);
    [requester, colleague, agent] = await Promise.all([createUser(app, admin), createUser(app, admin), createUser(app, admin, ['agent'])]);
    box.put(`Message-ID: <old@x>\nFrom: ${requester.email}\nSubject: From before FlowDesk\n\nOld`);
    box.messages[0].receivedAt = new Date(Date.now() - 86_400_000);
    await save().expect(200);
  });
  afterAll(() => app?.close());

  it('is set up by admins, and never shows the password', async () => {
    await http().get('/api/inbound-mail').set('Cookie', agent.cookie).expect(403);
    await http().put('/api/inbound-mail').set('Cookie', agent.cookie).send(settings()).expect(403);
    const state = await get('inbound-mail');
    expect(JSON.stringify(state)).not.toContain('mailbox-password');
    expect(state.mailbox).toMatchObject({ address: support, lastError: null, lastOkAt: expect.any(String) });
    expect(box.settings?.password).toBe('mailbox-password');
    const { rows } = await app.get<Db>(getDrizzleToken()).execute(sql`select password_encrypted from mailboxes`);
    expect(JSON.stringify(rows)).not.toContain('mailbox-password');
    // What was in the mailbox already stays there.
    expect(state.emails.filter((e: { subject: string }) => e.subject === 'From before FlowDesk')).toEqual([]);

    // The saved password goes only to the server it was given for.
    await save({ password: undefined, host: 'imap.elsewhere.example' }).expect(400);
    await save({ password: undefined, security: 'none' }).expect(400);
    await save({ password: undefined, folder: 'INBOX' }).expect(200);
  });

  it('raises an incident for the sender, once', async () => {
    const id = `<${randomUUID()}@client.example>`;
    const email = await receive(requester.email.toUpperCase(), { id, subject: 'Fwd: Printer is jammed', text: 'It says PC LOAD LETTER.\n\n-- \nAsha, Finance' });
    expect(email).toMatchObject({ outcome: 'ticket', note: null });
    const ticket = await get(`tickets/${email.ticket!.number}`, requester.cookie);
    expect(ticket).toMatchObject({ type: 'incident', title: 'Printer is jammed', description: 'It says PC LOAD LETTER.', requester: { id: requester.id } });
    expect(box.messages.at(-1)!.seen).toBe(true);

    // Delivered twice, or the folder renumbered: still one ticket.
    const before = (await get('inbound-mail')).emails.length;
    await receive(requester.email, { id });
    box.uidValidity = '2';
    await http().post('/api/inbound-mail/check').set('Cookie', admin).expect(200);
    const { emails } = await get('inbound-mail');
    expect(emails.length).toBe(before);
  });

  it('threads a reply by our Message-ID, and by the number in the subject', async () => {
    const raised = await receive(requester.email, { subject: 'VPN drops' });
    const { number } = raised.ticket!;
    await deliverEmails(app);
    const sent = mailbox(app).filter({ to: requester.email, subject: new RegExp(number) }).at(-1)!;
    expect(sent.subject).toContain(`[${number}]`);
    expect(sent.message.replyTo[0].address).toBe(support);
    expect(sent.message.headers['Auto-Submitted']).toBe('auto-generated');

    const byId = await receive(requester.email, {
      subject: 'a new subject',
      headers: [`In-Reply-To: ${sent.message.messageId}`],
      text: 'Only at home.\n\nOn Fri, 18 Dec 2026 at 19:05, FlowDesk <x@example.com> wrote:\n> Hi',
    });
    expect(byId).toMatchObject({ outcome: 'comment', ticket: { number } });
    expect(await receive(requester.email, { subject: `Re: [${number}] VPN drops`, text: 'Now at work too.' })).toMatchObject({ outcome: 'comment', ticket: { number } });
    const comments = await get(`tickets/${number}/comments`, requester.cookie);
    expect(comments.map((c: { body: string; internal: boolean; author: { id: string } }) => [c.body, c.internal, c.author.id])).toEqual([
      ['Only at home.', false, requester.id],
      ['Now at work too.', false, requester.id],
    ]);

    // Quoting the number of someone else's ticket shows and changes nothing on it.
    const stranger = await receive(colleague.email, { subject: `Re: [${number}] VPN drops`, text: 'Mine too' });
    expect(stranger.outcome).toBe('ticket');
    expect(stranger.ticket!.number).not.toBe(number);
  });

  it('puts a reply to a merged ticket on the one that goes on, and a reply to a closed one in a new ticket', async () => {
    const duplicate = (await receive(requester.email, { subject: 'Mail is slow' })).ticket!;
    const survivor = (await receive(colleague.email, { subject: 'Mail is very slow' })).ticket!;
    await http().post(`/api/tickets/${duplicate.number}/merge`).set('Cookie', admin).send({ into: survivor.number }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await receive(requester.email, { subject: `Re: [${duplicate.number}] Mail is slow` })).toMatchObject({ outcome: 'comment', ticket: { number: survivor.number } });

    await app.get<Db>(getDrizzleToken()).execute(sql`update tickets set status = 'closed', closed_at = now() where id = ${survivor.id}`);
    const late = await receive(colleague.email, { subject: `Re: [${survivor.number}] Mail is very slow`, text: 'It is back.' });
    expect(late).toMatchObject({ outcome: 'ticket' });
    expect(late.ticket!.number).not.toBe(survivor.number);
  });

  it('ignores unknown senders, or gives them an account, as the workspace chooses', async () => {
    const stranger = `new-${randomUUID()}@example.com`;
    expect(await receive(stranger)).toMatchObject({ outcome: 'ignored', note: 'No account has this address', ticket: null });
    // A run of this file within the last hour leaves its flood of new people behind.
    await app.get<Db>(getDrizzleToken()).execute(sql`update audit_log set created_at = created_at - interval '2 hours' where entity_type = 'user' and action = 'created' and actor_id is null`);
    await save({ password: undefined, unknownSenders: 'create' }).expect(200);
    const email = await receive(stranger);
    expect(email.outcome).toBe('ticket');
    expect((await get(`tickets/${email.ticket!.number}`)).requester).toMatchObject({ name: 'Someone' });
    const person = (await get('users')).find((u: { email: string }) => u.email === stranger);
    expect(person.roles).toEqual(['requester']);

    // Someone whose account was switched off isn't let back in by email.
    await http().patch(`/api/users/${person.id}`).set('Cookie', admin).send({ active: false }).expect(200);
    expect(await receive(stranger)).toMatchObject({ outcome: 'ignored', note: 'The sender’s account is switched off' });
    await save({ password: undefined }).expect(200);
  });

  it('ignores automatic replies, bounces and itself', async () => {
    const ticket = (await receive(requester.email)).ticket!;
    const subject = `Re: [${ticket.number}] Printer`;
    expect(await receive(requester.email, { subject, headers: ['Auto-Submitted: auto-replied'] })).toMatchObject({ outcome: 'ignored', ticket: null });
    expect(await receive(requester.email, { headers: ['Precedence: bulk'] })).toMatchObject({ outcome: 'ignored' });
    expect(await receive('mailer-daemon@example.com')).toMatchObject({ outcome: 'ignored' });
    expect(await receive(support)).toMatchObject({ outcome: 'ignored', note: 'Sent by FlowDesk itself' });
    expect(await get(`tickets/${ticket.number}/comments`)).toEqual([]);

    // Our own notification, looped back into the mailbox.
    await deliverEmails(app);
    const ours = mailbox(app).filter({ to: requester.email }).at(-1)!;
    box.put(ours.message.toMime().toString());
    const { body } = await http().post('/api/inbound-mail/check').set('Cookie', admin).expect(200);
    expect(body.emails[0].outcome).toBe('ignored');
  });

  it('adds allowed attachments and names the refused ones', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)]);
    const exe = Buffer.concat([Buffer.from('MZ'), randomBytes(400), Buffer.from([0])]);
    const raised = await receive(requester.email, { raw: withFiles('See the picture.', [['screen.png', png], ['setup.exe', exe]]) });
    expect(raised).toMatchObject({ outcome: 'ticket', note: 'Not added: setup.exe (type not allowed)' });
    const { number } = raised.ticket!;
    expect((await get(`tickets/${number}`)).description).toBe('See the picture.\n\n[Not added: setup.exe (type not allowed)]');
    const [first] = await get(`tickets/${number}/comments`);
    expect(first.attachments).toMatchObject([{ fileName: 'screen.png', contentType: 'image/png', sizeBytes: png.length }]);

    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 'a');
    const reply = await receive(requester.email, { subject: `Re: [${number}] x`, raw: withFiles('The log.', [['big.log', big], ['small.log', Buffer.from('line 1')]]) });
    expect(reply).toMatchObject({ outcome: 'comment', note: 'Not added: big.log (over 10 MB)' });
    const last = (await get(`tickets/${number}/comments`)).at(-1);
    expect(last.body).toBe('The log.\n\n[Not added: big.log (over 10 MB)]');
    expect(last.attachments.map((a: { fileName: string }) => a.fileName)).toEqual(['small.log']);
  });

  it('stops a sender who raises too many tickets, and reads on after a failure', async () => {
    const noisy = await createUser(app, admin);
    for (let i = 0; i < 20; i++) box.put(`Authentication-Results: mx.example.com; dmarc=pass\nMessage-ID: <${randomUUID()}@x>\nFrom: ${noisy.email}\nSubject: Alert ${i}\n\nAlert`);
    expect((await receive(noisy.email)).note).toMatch(/More than 20 tickets/);

    box.down = 'The server refused the user name or password.';
    const { body } = await http().post('/api/inbound-mail/check').set('Cookie', admin).expect(200);
    expect(body.mailbox.lastError).toBe('The server refused the user name or password.');
    box.put(`Authentication-Results: mx.example.com; dmarc=pass\nMessage-ID: <${randomUUID()}@x>\nFrom: ${requester.email}\nSubject: Sent while it was down\n\nHi`);
    box.down = null;
    await app.get(InboundMailService).pollAll();
    const state = await get('inbound-mail');
    expect(state.mailbox.lastError).toBeNull();
    expect(state.emails[0]).toMatchObject({ subject: 'Sent while it was down', outcome: 'ticket' });
  });

  it('reads a mailbox once at a time, and no longer once removed', async () => {
    box.put(`Authentication-Results: mx.example.com; dmarc=pass\nMessage-ID: <${randomUUID()}@x>\nFrom: ${requester.email}\nSubject: Only once please\n\nHi`);
    const service = app.get(InboundMailService);
    await Promise.all([service.pollAll(), service.pollAll(), service.pollAll()]);
    expect((await get('inbound-mail')).emails.filter((e: { subject: string }) => e.subject === 'Only once please')).toHaveLength(1);
    await http().delete('/api/inbound-mail').set('Cookie', admin).expect(204);
    expect((await get('inbound-mail')).mailbox).toBeNull();
    expect(await service.pollAll()).toEqual({ read: 0 });
  });

  it('holds an email nothing proves the sender of, until an admin lets it in', async () => {
    await save().expect(200);
    const forged = { subject: 'Reset my password please', checked: 'mx.example.com; spf=pass smtp.mailfrom=me@evil.example; dkim=none' };
    const held = await receive(requester.email, { ...forged, headers: ['Authentication-Results: mx.example.com; dmarc=pass'] });
    expect(held).toMatchObject({ outcome: 'held', ticket: null, note: 'mx.example.com could not confirm who sent it' });
    expect(await receive(requester.email, { ...forged, checked: 'other.example.net; dmarc=pass' })).toMatchObject({ outcome: 'held', note: expect.stringContaining('other.example.net') });
    const act = (id: string, what: string, cookie = admin) => http().post(`/api/inbound-mail/emails/${id}/${what}`).set('Cookie', cookie);
    await act(held.id, 'release', agent.cookie).expect(403);
    const { body } = await act(held.id, 'release').expect(200);
    expect(body.emails.find((e: { id: string }) => e.id === held.id)).toMatchObject({ outcome: 'ticket', ticket: { number: expect.any(String) } });
    await act(held.id, 'release').expect(404);

    const unwanted = await receive(requester.email, forged);
    await act(unwanted.id, 'discard').expect(200);
    await act(unwanted.id, 'release').expect(404);
    const gone = await receive(requester.email, forged);
    box.messages.pop();
    await act(gone.id, 'release').expect(409);
    expect((await get('inbound-mail')).emails.find((e: { id: string }) => e.id === gone.id).outcome).toBe('held');
  });

  it('gives a flood of strangers no accounts past the twentieth', async () => {
    await save({ unknownSenders: 'create' }).expect(200);
    const db = app.get<Db>(getDrizzleToken());
    await db.execute(sql`insert into audit_log (org_id, entity_type, entity_id, action, changes) select org_id, 'user', gen_random_uuid(), 'created', '{}' from mailboxes, generate_series(1, 20)`);
    const from = `stranger-${randomUUID()}@example.com`;
    expect(await receive(from)).toMatchObject({ outcome: 'held', note: expect.stringContaining('More than 20 new people') });
    expect((await get('users')).some((u: { email: string }) => u.email === from)).toBe(false);
  });
});
