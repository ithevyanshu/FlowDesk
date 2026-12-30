import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Mailer } from '@nestjs/mail';
import { and, eq, gt, lte, or } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { AccountMail, type AccountMailData } from '../auth/account.mail.js';
import type { Db } from '../database/db.js';
import { signUps } from '../database/schema.js';
import { appUrl } from '../notifications/layout.js';
import { provisionOrganisation } from '../tenancy/provision.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { UsersRepository } from '../users/users.repository.js';
import type { SignUpDto } from './organisations.schemas.js';
import { SIGN_UP_CLOSED, signUpOpen } from './sign-up.js';

const LINK_LIFE = 24 * 3_600_000;
const HAS_ACCOUNT = 'That email already has an account. Sign in instead, or use another email.';
const idOf = (token: string) => createHash('sha256').update(token).digest('hex');
const isUniqueViolation = (e: unknown) =>
  (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

/** New workspaces: asked for on the sign-up page, made once the link in the email is used. */
@Injectable()
export class SignUpService {
  private readonly logger = new Logger(SignUpService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly access: AccessService,
    private readonly mailer: Mailer,
  ) {}

  /** Returns before the address is looked up, so neither the answer nor its timing says whether it has an account. */
  request(body: SignUpDto) {
    this.checkOpen();
    void this.start(body).catch((e: unknown) => this.logger.error(`A sign-up email could not be sent: ${e instanceof Error ? e.message : 'unknown error'}`));
  }

  private async start({ organisation, admin, timeZone }: SignUpDto) {
    const email = normalizeEmail(admin.email);
    // Not the name typed in the form: the owner of the address may never have filled it in.
    const send = (data: Omit<AccountMailData, 'name'>) => this.mailer.send(AccountMail, { to: email, data: { name: 'there', ...data } });
    if (await this.users.findByEmail(email)) {
      await send({
        subject: 'You already have a FlowDesk account',
        lines: ['Someone asked to start a FlowDesk workspace with this address, and it has an account already.', 'Sign in with it, or choose “Forgot your password?” there. To start another workspace, use another address.'],
        button: { url: `${appUrl()}/`, label: 'Sign in' },
      });
      return;
    }
    const token = randomBytes(32).toString('base64url');
    // One waits per address: a newer one replaces it.
    await this.db.delete(signUps).where(or(eq(signUps.email, email), lte(signUps.expiresAt, new Date())));
    await this.db.insert(signUps).values({ id: idOf(token), email, details: { organisation, timeZone, adminName: admin.name }, expiresAt: new Date(Date.now() + LINK_LIFE) });
    await send({
      subject: 'Start your FlowDesk workspace',
      lines: ['Someone asked to start a FlowDesk workspace with this address. If it was you, choose a password to make it.', 'The link works once, for 24 hours.'],
      button: { url: `${appUrl()}/signup/confirm?token=${token}`, label: 'Choose a password' },
    });
  }

  /** Makes the workspace the link is for. A link works once. */
  async confirm(token: string, password: string) {
    this.checkOpen();
    const passwordHash = await this.hasher.hash(password);
    let created: { orgId: string; adminId: string };
    try {
      created = await this.db.transaction(async (tx) => {
        const [asked] = await tx
          .delete(signUps)
          .where(and(eq(signUps.id, idOf(token)), gt(signUps.expiresAt, new Date())))
          .returning();
        if (!asked) throw new BadRequestException('This link was used already, or is more than a day old. Sign up again to get a new one.');
        const { organisation, timeZone, adminName } = asked.details;
        return provisionOrganisation(tx, { ...organisation, timeZone, admin: { email: asked.email, name: adminName, passwordHash, passwordChangeRequired: false } });
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(HAS_ACCOUNT);
      throw e;
    }
    // The new workspace's access rules, in memory with everyone else's.
    await this.access.reload();
    return created;
  }

  private checkOpen() {
    if (!signUpOpen()) throw new ForbiddenException(SIGN_UP_CLOSED);
  }
}
