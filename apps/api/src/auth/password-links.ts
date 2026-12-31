import { Injectable, Logger } from '@nestjs/common';
import { AuthenticationRegistry, PasswordResetService, type PasswordResetHandler, type PasswordResetLink } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Mailer } from '@nestjs/mail';
import { eq } from 'drizzle-orm';
import { maySignIn } from '../crm/portal-access.js';
import type { Db } from '../database/db.js';
import { auditLog, organisations, users } from '../database/schema.js';
import { UsersRepository } from '../users/users.repository.js';
import { AccountMail } from './account.mail.js';
import { CredentialsService } from './credentials.service.js';

/** How long a link to choose a password works. */
export const PASSWORD_LINK_TTL = '24h';

/** Links to choose a password: asked for on the sign-in page, or sent by whoever manages people. */
@Injectable()
export class PasswordLinks implements PasswordResetHandler {
  private readonly logger = new Logger(PasswordLinks.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly users: UsersRepository,
    private readonly credentials: CredentialsService,
    private readonly mailer: Mailer,
    private readonly resets: PasswordResetService,
    registry: AuthenticationRegistry,
  ) {
    registry.registerHandler('passwordReset', this);
  }

  /** Returns at once, and the same for every address: what it finds is never said. */
  request(email: string) {
    this.resets.request(email);
  }

  /** Only accounts that sign in with a password now. One without is not given a way in by a form anyone can fill. */
  async findUser(email: string) {
    const found = await this.users.findCredentials(email);
    if (!found?.passwordHash || !(await maySignIn(this.db, found.user))) return null;
    return { id: found.user.id, email: found.user.email, passwordHash: found.passwordHash };
  }

  async send({ userId, email, url }: PasswordResetLink) {
    const [user] = await this.db.select({ name: users.name, org: organisations.name, new: users.passwordChangeRequired }).from(users).innerJoin(organisations, eq(organisations.id, users.orgId)).where(eq(users.id, userId));
    if (!user) return;
    try {
      await this.mailer.send(AccountMail, {
        to: { address: email, name: user.name },
        data: {
          name: user.name,
          // One given out by an admin and never replaced: they may not know they have an account.
          subject: user.new ? `Your FlowDesk account at ${user.org}` : 'Choose your FlowDesk password',
          lines: user.new
            ? [`${user.org} has an account for you in FlowDesk, where it handles IT help and requests. Choose the password you sign in with, as ${email}.`, 'The link works once, for 24 hours.']
            : [`Choose the password you sign in to FlowDesk with, as ${email}. Your account is at ${user.org}.`, 'The link works once, for 24 hours. Your password stays as it is until you use it.'],
          button: { url, label: 'Choose a password' },
        },
      });
    } catch (e) {
      // Without the address or the link: system logs are read by admins.
      this.logger.error(`An email to choose a password could not be sent: ${e instanceof Error ? e.message : 'unknown error'}`);
      throw e;
    }
  }

  async updatePassword(userId: string, passwordHash: string) {
    const [user] = await this.db.update(users).set({ passwordHash, passwordChangeRequired: false, emailVerified: true }).where(eq(users.id, userId)).returning({ orgId: users.orgId });
    if (!user) return;
    await this.credentials.revokeTokens(userId, user.orgId, null);
    await this.db.insert(auditLog).values({ orgId: user.orgId, entityType: 'user', entityId: userId, actorId: userId, action: 'password_chosen_by_link', changes: {} });
  }
}
