import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { LockNotAcquiredError, Locks } from '@nestjs/locks';
import { StorageDisk, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import { and, count, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { simpleParser, type Attachment, type ParsedMail } from 'mailparser';
import { AccessService } from '../access/access.service.js';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import type { Db } from '../database/db.js';
import { auditLog, emailThreads, inboundEmails, mailboxes, ticketMerges, tickets } from '../database/schema.js';
import { orgId, withOrg } from '../tenancy/tenant.js';
import { ATTACHMENT_TYPES, detectAttachmentType, MAX_ATTACHMENT_SIZE, MAX_ATTACHMENTS_PER_NOTE } from '../tickets/attachment-rules.js';
import { CommentsService } from '../tickets/comments.service.js';
import { TicketPolicy } from '../tickets/ticket.policy.js';
import { TicketsService } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { answers, ignoreReason, numberIn, ownText, plainSubject, senderCheck } from './email-text.js';
import type { MailboxDto } from './inbound-mail.schemas.js';
import { MailboxClient, MailboxError, type MailboxMessage } from './mailbox.client.js';

type MailboxRow = typeof mailboxes.$inferSelect;
type Outcome = Pick<typeof inboundEmails.$inferSelect, 'outcome'> & { note?: string | null; ticketId?: string };

const PER_POLL = 50;
/** New tickets one sender can raise by email in an hour: a stop for mail loops no header gives away. */
const TICKETS_PER_HOUR = 20;
/** New accounts emails can make in an hour, from however many addresses. The rest wait for an admin. */
const NEW_PEOPLE_PER_HOUR = 20;
/** An email that keeps failing for a reason of ours is given up after this many polls. */
const ATTEMPTS = 3;
const KEEP_DAYS = 365;
const DAY = 86_400_000;
/** How far the mail server's clock may be behind ours. */
const SKEW = 3_600_000;
/** Pictures in a signature are smaller than this; pasted screenshots aren't. */
const SIGNATURE_PICTURE = 8 * 1024;

/**
 * Turns the emails in a workspace's support mailbox into tickets and replies. Each is done as its
 * sender, through the same services as the app: access rules, routing, SLAs and emails all apply.
 */
@Injectable()
export class InboundMailService {
  private readonly logger = new Logger(InboundMailService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly client: MailboxClient,
    private readonly locks: Locks,
    private readonly users: UsersRepository,
    private readonly tickets: TicketsService,
    private readonly comments: CommentsService,
    private readonly authorization: AuthorizationService,
    private readonly disk: StorageDisk,
    private readonly access: AccessService,
  ) {}

  // ---------------------------------------------------------------- settings

  async overview() {
    const row = await this.mine();
    const emails = await this.db
      .select({
        id: inboundEmails.id,
        from: inboundEmails.fromAddress,
        subject: inboundEmails.subject,
        outcome: inboundEmails.outcome,
        note: inboundEmails.note,
        receivedAt: inboundEmails.receivedAt,
        ticket: { id: tickets.id, number: tickets.number, type: tickets.type },
      })
      .from(inboundEmails)
      .leftJoin(tickets, eq(tickets.id, inboundEmails.ticketId))
      .where(eq(inboundEmails.orgId, orgId()))
      .orderBy(desc(inboundEmails.createdAt))
      .limit(50);
    return {
      /** Without SECRETS_KEY on the server no password can be kept. */
      passwordStorable: Buffer.from(process.env.SECRETS_KEY ?? '', 'base64').length === 32,
      /** Off for the whole server, whatever the workspace sets. */
      serverOn: process.env.INBOUND_MAIL !== 'off',
      mailbox: row ? {
        enabled: row.enabled,
        address: row.address,
        host: row.host,
        port: row.port,
        security: row.security,
        username: row.username,
        folder: row.folder,
        unknownSenders: row.unknownSenders,
        senderCheck: row.senderCheck,
        authServer: row.authServer,
        lastPollAt: row.lastPollAt,
        lastOkAt: row.lastOkAt,
        lastError: row.lastError,
      } : null,
      emails,
    };
  }

  async save(user: User, { password, ...input }: MailboxDto) {
    const before = await this.mine();
    const moved = !before || before.host !== input.host || before.port !== input.port || before.username !== input.username;
    // Otherwise the saved password could be sent to a server of someone else's choosing.
    if (!password && (moved || before.security !== input.security)) throw new BadRequestException('Enter the mailbox’s password again: the server, user name or encryption changed');
    const set = {
      ...input,
      ...(password && { passwordEncrypted: encryptSecret(password) }),
      // Another mailbox or folder, or one switched back on: only what arrives from now on.
      ...((moved || before.folder !== input.folder || (input.enabled && !before.enabled)) && { uidValidity: null, lastUid: 0, since: new Date(Date.now() - SKEW) }),
      lastError: null,
      updatedAt: new Date(),
    };
    const { passwordEncrypted: _p, uidValidity: _v, lastUid: _u, since: _s, lastError: _e, updatedAt: _t, ...shown } = set as typeof set & Record<string, unknown>;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [key, to] of Object.entries(shown)) {
      const from = before?.[key as keyof MailboxRow] ?? null;
      if (from !== to) changes[`mailbox ${key}`] = { from, to };
    }
    if (password) changes['mailbox password'] = { from: before ? 'set' : null, to: 'set' };
    await this.db.transaction(async (tx) => {
      if (before) await tx.update(mailboxes).set(set).where(eq(mailboxes.orgId, orgId()));
      else await tx.insert(mailboxes).values({ ...set, passwordEncrypted: set.passwordEncrypted!, orgId: orgId() });
      await this.audit(tx, user.id, changes);
    });
    // Try it at once, so a wrong password shows here and not a minute later.
    if (input.enabled) await this.read(orgId()).catch(passing);
    return this.overview();
  }

  async remove(user: User) {
    await this.db.transaction(async (tx) => {
      const gone = await tx.delete(mailboxes).where(eq(mailboxes.orgId, orgId())).returning({ address: mailboxes.address });
      if (!gone.length) throw new NotFoundException('There is no support mailbox');
      await this.audit(tx, user.id, { 'mailbox address': { from: gone[0].address, to: null } });
    });
  }

  async check() {
    const row = await this.mine();
    if (!row?.enabled) throw new BadRequestException('Set up and switch on the mailbox first');
    try {
      await this.read(orgId());
    } catch (e) {
      if (e instanceof LockNotAcquiredError) throw new ConflictException('The mailbox is being read right now. Look again in a moment.');
      throw e;
    }
    return this.overview();
  }

  // ---------------------------------------------------------------- held emails

  /** Reads a held email again, and handles it as if its sender had been proved: the admin says so. */
  async release(user: User, id: string) {
    const row = await this.mine();
    if (!row) throw new BadRequestException('Set up the mailbox first');
    const back = 'It isn’t in the mailbox any more. Ask them to write again.';
    try {
      await this.locks.withLock(`inbound-mail:${orgId()}`, async () => {
        const [email] = await this.db.update(inboundEmails).set({ outcome: 'processing' }).where(this.held(id)).returning();
        if (!email) throw new NotFoundException('That email isn’t held');
        const hold = () => this.db.update(inboundEmails).set({ outcome: 'held' }).where(eq(inboundEmails.id, id));
        let done = false;
        try {
          await this.client.open({ ...row, password: decryptSecret(row.passwordEncrypted) }, async (box) => {
            if (!email.uid || email.uidValidity !== box.uidValidity) throw new ConflictException(back);
            for await (const message of box.after(email.uid - 1, 1)) {
              const { mail, messageId } = await this.parse(row, message);
              if (message.uid !== email.uid || !mail || messageId !== email.messageId) break;
              await this.audit(this.db, user.id, { 'held email let in': { from: null, to: `${email.fromAddress}: ${email.subject}`.slice(0, 200) } });
              done = await this.finish(row, email, mail, true);
              return;
            }
            throw new ConflictException(back);
          });
        } catch (e) {
          if (!done) await hold();
          throw e instanceof MailboxError ? new BadRequestException(e.message) : e;
        }
        if (!done) {
          await hold();
          throw new ConflictException('It could not be handled just now. Try again in a moment.');
        }
      });
    } catch (e) {
      if (e instanceof LockNotAcquiredError) throw new ConflictException('The mailbox is being read right now. Try again in a moment.');
      throw e;
    }
    return this.overview();
  }

  async discard(id: string) {
    const gone = await this.db.update(inboundEmails).set({ outcome: 'ignored', note: 'Discarded by an admin' }).where(this.held(id)).returning({ id: inboundEmails.id });
    if (!gone.length) throw new NotFoundException('That email isn’t held');
    return this.overview();
  }

  private held(id: string) {
    return and(eq(inboundEmails.id, id), eq(inboundEmails.orgId, orgId()), eq(inboundEmails.outcome, 'held'));
  }

  // ---------------------------------------------------------------- reading

  /** Every workspace's mailbox, a few at a time; one that fails doesn't hold up the others. */
  async pollAll() {
    const queue = (await this.db.select({ orgId: mailboxes.orgId }).from(mailboxes).where(eq(mailboxes.enabled, true))).map((m) => m.orgId);
    let read = 0;
    const worker = async () => {
      for (let org = queue.shift(); org; org = queue.shift()) {
        const id = org;
        try {
          read += await withOrg(id, () => this.read(id));
        } catch (e) {
          if (!(e instanceof LockNotAcquiredError)) this.logger.error(`Support mailbox of workspace ${id}: ${String(e)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    return { read };
  }

  /** Reads one mailbox, on one instance at a time. A failure to connect is recorded, not thrown. */
  private read(org: string): Promise<number> {
    return this.locks.withLock(`inbound-mail:${org}`, async (lock) => {
      const row = await this.db.query.mailboxes.findFirst({ where: and(eq(mailboxes.orgId, org), eq(mailboxes.enabled, true)) });
      if (!row) return 0;
      // Saved settings may change meanwhile: what this run learns belongs to these ones only.
      const record = (set: Partial<MailboxRow>) => this.db.update(mailboxes).set({ ...set, updatedAt: row.updatedAt }).where(and(eq(mailboxes.orgId, org), eq(mailboxes.updatedAt, row.updatedAt)));
      let handled = 0;
      try {
        await this.client.open({ ...row, password: decryptSecret(row.passwordEncrypted) }, async (box) => {
          const first = row.uidValidity === null;
          const renumbered = !first && row.uidValidity !== box.uidValidity;
          const since = renumbered && row.lastOkAt && row.lastOkAt > row.since ? new Date(row.lastOkAt.getTime() - SKEW) : row.since;
          let last = first ? box.uidNext - 1 : renumbered ? 0 : row.lastUid;
          // New to this folder: start after what is already in it. Renumbered: look through it again,
          // and leave what was read before to its Message-ID.
          if (first || renumbered) await record({ uidValidity: box.uidValidity, lastUid: last, since });
          for await (const message of box.after(last, PER_POLL)) {
            if (lock.signal.aborted) return;
            if (message.receivedAt >= since) {
              if (!(await this.handle(row, message, box.uidValidity))) return; // again at the next poll
              handled++;
              await box.seen(message.uid);
            }
            last = message.uid;
            await record({ lastUid: last });
          }
        });
        await record({ lastPollAt: new Date(), lastOkAt: new Date(), lastError: null });
      } catch (e) {
        if (!(e instanceof MailboxError)) this.logger.error(`Support mailbox of workspace ${org}: ${String(e)}`);
        await record({ lastPollAt: new Date(), lastError: e instanceof MailboxError || e instanceof HttpException ? e.message : 'The connection broke off. It will be tried again.' });
      }
      await this.db.delete(inboundEmails).where(and(eq(inboundEmails.orgId, org), lt(inboundEmails.createdAt, new Date(Date.now() - KEEP_DAYS * DAY))));
      return handled;
    });
  }

  /** The email, and what tells it from every other. */
  private async parse(box: Pick<MailboxRow, 'uidValidity'>, { source, uid }: MailboxMessage) {
    let mail: ParsedMail | null = null;
    let unreadable = source ? null : 'Over 70 MB';
    if (source) {
      try {
        mail = await simpleParser(source, { skipImageLinks: true, maxHtmlLengthToParse: 2_000_000 });
      } catch {
        unreadable = 'Not a readable email';
      }
    }
    const messageId = (mail?.messageId ?? `<${source ? createHash('sha256').update(source).digest('hex') : `uid-${box.uidValidity}-${uid}`}@no-message-id>`).slice(0, 900);
    return { mail, messageId, unreadable };
  }

  /** One email, once. False when it should be tried again later. */
  private async handle(box: MailboxRow, message: MailboxMessage, uidValidity: string): Promise<boolean> {
    const { mail, messageId, unreadable } = await this.parse(box, message);
    const [email] = await this.db
      .insert(inboundEmails)
      .values({ orgId: box.orgId, uid: message.uid, uidValidity, messageId, fromAddress: mail?.from?.value[0]?.address?.slice(0, 320) ?? '', subject: clean(mail?.subject).slice(0, 500), receivedAt: message.receivedAt })
      .onConflictDoUpdate({
        target: [inboundEmails.orgId, inboundEmails.messageId],
        set: { attempts: sql`${inboundEmails.attempts} + 1` },
        // Anything but a run that was cut off is done already.
        setWhere: eq(inboundEmails.outcome, 'processing'),
      })
      .returning();
    if (!email) return true;
    return this.finish(box, email, mail, false, unreadable);
  }

  private async finish(box: MailboxRow, email: typeof inboundEmails.$inferSelect, mail: ParsedMail | null, trusted: boolean, unreadable: string | null = null) {
    const { messageId } = email;
    const finish = async ({ outcome, note, ticketId }: Outcome) => {
      await this.db.update(inboundEmails).set({ outcome, note: note ?? null, ticketId: ticketId ?? null }).where(eq(inboundEmails.id, email.id));
      if (ticketId) await this.db.insert(emailThreads).values({ orgId: box.orgId, messageId, ticketId }).onConflictDoNothing();
      return true;
    };
    if (!mail) return finish({ outcome: 'failed', note: unreadable });
    try {
      return await finish(await this.act(box, mail, email.fromAddress, trusted));
    } catch (e) {
      // Refused by the same rules as in the app: trying again won't change it.
      if (e instanceof HttpException && e.getStatus() < 500) return finish({ outcome: 'failed', note: e.message.slice(0, 500) });
      this.logger.error(`Email ${email.id} could not be handled (attempt ${email.attempts}): ${String(e)}`);
      return email.attempts >= ATTEMPTS ? finish({ outcome: 'failed', note: 'Something went wrong in FlowDesk; the server’s log says more' }) : false;
    }
  }

  private async act(box: MailboxRow, mail: ParsedMail, from: string, trusted: boolean): Promise<Outcome> {
    const reason = ignoreReason(mail, [box.address, box.username, ownAddress()].map((a) => a.toLowerCase()));
    if (reason) return { outcome: 'ignored', note: reason };

    const account = await this.users.findByEmail(from);
    if (account && account.orgId !== box.orgId) return { outcome: 'ignored', note: 'The sender’s account is in another workspace' };
    const known = account && (await this.users.findById(account.id)); // active people only
    if (account && !known) return { outcome: 'ignored', note: 'The sender’s account is switched off' };
    if (!known && box.unknownSenders === 'ignore') return { outcome: 'ignored', note: 'No account has this address' };
    // Anyone can write any address in From: without proof, it would speak for whoever's it is.
    if (!trusted && box.senderCheck === 'verified') {
      const { ok, server } = senderCheck(mail, box.authServer);
      if (!ok) return { outcome: 'held', note: heldNote(box.authServer, server) };
    }

    const ticket = known ? await this.ticketFor(mail) : null;
    const text = mail.text ?? '';
    if (known && ticket && (await this.authorization.can(TicketPolicy, 'view', known, ticket))) {
      if (await this.authorization.can(TicketPolicy, 'comment', known, ticket)) {
        const { files, refused } = await this.files(mail);
        const body = withRefused(ownText(text, { reply: true }), refused, 10_000);
        if (!body && !files.length) return { outcome: 'ignored', note: 'Nothing in it besides the quoted message', ticketId: ticket.id };
        // The comments service deletes the files itself when it refuses the comment.
        await this.comments.create(known, ticket.id, { body, internal: false }, files);
        return { outcome: 'comment', note: refusedNote(refused), ticketId: ticket.id };
      }
      if (ticket.status !== 'closed' && ticket.status !== 'rejected') return { outcome: 'ignored', note: `The sender can read ${ticket.number} but not reply on it` };
      // Closed for good: what they write is a new matter, below.
    }

    if (await this.overLimit(box.orgId, from)) return { outcome: 'ignored', note: `More than ${TICKETS_PER_HOUR} tickets from this address in an hour` };
    if (!known && !trusted && (await this.manyNewPeople(box.orgId))) return { outcome: 'held', note: `More than ${NEW_PEOPLE_PER_HOUR} new people wrote in within an hour` };
    const sender = known ?? (await this.addPerson(box, mail, from));
    const { files, refused } = await this.files(mail);
    let created: { id: string };
    try {
      const title = plainSubject(mail.subject);
      created = await this.tickets.create(sender, {
        type: 'incident',
        title: (title.length < 3 ? `Email from ${sender.name}` : title).slice(0, 200),
        description: withRefused(ownText(text, { reply: false }), refused, 20_000),
      });
    } catch (e) {
      await this.comments.discardUploads(files);
      throw e;
    }
    let note = refusedNote(refused);
    if (files.length) {
      // The ticket exists now: a problem with its files mustn't raise it a second time.
      await this.comments.create(sender, created.id, { body: '', internal: false }, files).catch((e: unknown) => {
        this.logger.warn(`Files of an emailed ticket were not added: ${String(e)}`);
        note = 'The ticket was raised, but its attachments could not be added';
      });
    }
    return { outcome: 'ticket', note, ticketId: created.id };
  }

  /** The ticket an email answers: by the Message-IDs it refers to, else by the number in its subject. Merged ones lead to the ticket that goes on. */
  private async ticketFor(mail: ParsedMail) {
    const ids = answers(mail);
    const threads = ids.length
      ? await this.db
          .select()
          .from(emailThreads)
          .where(and(eq(emailThreads.orgId, orgId()), inArray(emailThreads.messageId, ids)))
      : [];
    let id = ids.map((m) => threads.find((t) => t.messageId === m)?.ticketId).find(Boolean);
    const number = numberIn(mail.subject);
    if (!id && number) {
      id = (await this.db.query.tickets.findFirst({ where: and(eq(tickets.orgId, orgId()), eq(tickets.number, number)), columns: { id: true } }))?.id;
    }
    if (!id) return null;
    const [merged] = await this.db.select({ id: ticketMerges.survivorId }).from(ticketMerges).where(eq(ticketMerges.duplicateId, id));
    return this.tickets.row(merged?.id ?? id);
  }

  private async overLimit(org: string, from: string) {
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(inboundEmails)
      .where(and(eq(inboundEmails.orgId, org), eq(inboundEmails.fromAddress, from), eq(inboundEmails.outcome, 'ticket'), gte(inboundEmails.createdAt, new Date(Date.now() - 3_600_000))));
    return n >= TICKETS_PER_HOUR;
  }

  /** Whether strangers are writing in faster than people do: each would get an account. */
  private async manyNewPeople(org: string) {
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, org), eq(auditLog.entityType, 'user'), eq(auditLog.action, 'created'), isNull(auditLog.actorId), gte(auditLog.createdAt, new Date(Date.now() - 3_600_000))));
    return n >= NEW_PEOPLE_PER_HOUR;
  }

  /**
   * An account without a password. With the CRM in use, whoever writes in from outside is a customer:
   * whatever is done with the account later, it never opens the workspace's own side. Without it
   * they're a requester, whom an admin gives a password when they want to sign in.
   */
  private async addPerson(box: MailboxRow, mail: ParsedMail, email: string) {
    const name = clean(mail.from?.value[0]?.name).slice(0, 200) || email.split('@')[0];
    const user = await this.users.create({ email, name, roles: [this.access.inUse('contacts') ? 'customer' : 'requester'] });
    await this.db.insert(auditLog).values({ orgId: box.orgId, entityType: 'user', entityId: user.id, actorId: null, action: 'created', changes: { source: { from: null, to: 'an email to the support mailbox' } } });
    return user;
  }

  /** Stores what the attachment rules allow, checked from the bytes as for an upload, and names the rest. */
  private async files(mail: ParsedMail) {
    const engine = uploadToDisk({ disk: this.disk, contentTypes: ATTACHMENT_TYPES, detectContentType: detectAttachmentType });
    const files: StoredUpload[] = [];
    const refused: string[] = [];
    try {
      for (const a of mail.attachments.filter((f) => !isDecoration(f))) {
        const name = clean(a.filename).slice(0, 255) || (a.contentType.startsWith('image/') ? `picture.${a.contentType.split('/')[1]}` : 'attachment');
        if (a.size > MAX_ATTACHMENT_SIZE) refused.push(`${name} (over 10 MB)`);
        else if (files.length >= MAX_ATTACHMENTS_PER_NOTE) refused.push(`${name} (more than ${MAX_ATTACHMENTS_PER_NOTE} files)`);
        else {
          const file = { fieldname: 'files', originalname: name, encoding: '7bit', mimetype: a.contentType };
          try {
            const stored = await new Promise<Partial<StoredUpload>>((resolve, reject) =>
              engine._handleFile(null, { ...file, stream: Readable.from([a.content]) }, (error?: unknown, info?: Partial<StoredUpload>) => (error ? reject(error as Error) : resolve(info!))),
            );
            files.push({ ...file, ...stored } as StoredUpload);
          } catch (e) {
            if (!(e instanceof HttpException)) throw e;
            refused.push(`${name} (type not allowed)`);
          }
        }
      }
    } catch (e) {
      await this.comments.discardUploads(files);
      throw e;
    }
    return { files, refused };
  }

  private mine() {
    return this.db.query.mailboxes.findFirst({ where: eq(mailboxes.orgId, orgId()) });
  }

  private async audit(tx: Pick<Db, 'insert'>, actorId: string, changes: Record<string, { from: unknown; to: unknown }>) {
    if (!Object.keys(changes).length) return;
    await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId, action: 'updated', changes });
  }
}

/** Another instance reading the mailbox right now is as good as reading it here. */
const passing = (e: unknown) => {
  if (!(e instanceof LockNotAcquiredError)) throw e;
};

const heldNote = (named: string | null, seen: string | null) => {
  if (named) return seen === named ? `${named} could not confirm who sent it` : `It has no check by ${named}${seen ? `, only by ${seen}` : ''}`;
  return `Name the mail server whose checks to trust in the mailbox settings${seen ? `. This one was checked by ${seen}` : ''}`;
};

/** One line, without control characters. */
const clean = (s: string | undefined) =>
  [...(s ?? '')].map((c) => (c.charCodeAt(0) < 0x20 || c === '\u007f' ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();

/** What FlowDesk's own emails come from. */
const ownAddress = () => /<([^>]+)>/.exec(process.env.MAIL_FROM ?? '')?.[1] ?? process.env.MAIL_FROM ?? 'flowdesk@itsm.local';

/** Signature logos, and the parts mail programs add for themselves. */
const isDecoration = (a: Attachment) =>
  (a.related && a.contentType.startsWith('image/') && a.size < SIGNATURE_PICTURE) || ['application/pgp-signature', 'application/pkcs7-signature', 'application/x-pkcs7-signature'].includes(a.contentType);

const refusedNote = (refused: string[]) => (refused.length ? `Not added: ${refused.join(', ')}`.slice(0, 500) : null);

const withRefused = (text: string, refused: string[], max: number) => {
  const note = refusedNote(refused);
  const tail = note ? `\n\n[${note}]` : '';
  const room = max - tail.length;
  return ((text.length > room ? `${text.slice(0, room - 1)}…` : text) + tail).trim();
};
