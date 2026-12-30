import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { MfaService, SessionService, SignInService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { mfaAuthenticators } from '../database/auth-schema.js';
import type { Db } from '../database/db.js';
import { auditLog } from '../database/schema.js';
import { orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { CredentialsService } from './credentials.service.js';
import { twoStepKey } from './two-step.js';

/** Two-step sign-in: a code from an authenticator app after the password. */
@Injectable()
export class TwoStepService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly mfa: MfaService,
    private readonly signIns: SignInService,
    private readonly sessions: SessionService,
    private readonly credentials: CredentialsService,
    private readonly access: AccessService,
  ) {}

  /** Read from the table, not the library: with SECRETS_KEY gone it would say nobody has a second step. */
  async isOn(userId: string) {
    const [row] = await this.db
      .select({ id: mfaAuthenticators.userId })
      .from(mfaAuthenticators)
      .where(and(eq(mfaAuthenticators.userId, userId), eq(mfaAuthenticators.confirmed, true)));
    return !!row;
  }

  /** Before a password alone signs someone in: refuses when their second step can't be asked for. */
  async checkCanAsk(userId: string) {
    if (!twoStepKey() && (await this.isOn(userId)))
      throw new ServiceUnavailableException('This account has two-step sign-in, and this server can’t check it: its SECRETS_KEY is missing. Ask whoever runs it.');
  }

  async status(user: User) {
    const on = await this.isOn(user.id);
    return {
      available: !!twoStepKey(),
      on,
      required: this.access.asksTwoStep(user),
      recoveryCodes: on ? await this.mfa.remainingRecoveryCodes(user.id) : 0,
    };
  }

  /** The secret for an authenticator app. Nothing changes until a code from it is confirmed. */
  async start(user: User, password: string) {
    if (!twoStepKey()) throw new BadRequestException('This server can’t keep authenticators yet: whoever runs it sets SECRETS_KEY first');
    await this.checkPassword(user, password);
    if (await this.isOn(user.id)) throw new ConflictException('Two-step sign-in is on already. Turn it off first to use another app.');
    return this.mfa.enroll(user.id, user.email);
  }

  /** Turns it on. Every other browser is signed out, as none of them showed a code. */
  async confirm(user: User, code: string) {
    if (!(await this.signIns.confirmMfa(user.id, code))) throw new BadRequestException('That code isn’t right. Codes change every 30 seconds: try the next one, and check your phone’s clock.');
    const live = await this.sessions.list(user.id);
    for (const s of live) if (s.mfa !== 'verified') await this.sessions.revoke(s.id, { userId: user.id });
    await this.audit(user, user.id, 'two_step_on');
    return { recoveryCodes: await this.mfa.generateRecoveryCodes(user.id) };
  }

  async newCodes(user: User, password: string) {
    await this.checkPassword(user, password);
    const recoveryCodes = await this.mfa.generateRecoveryCodes(user.id);
    await this.audit(user, user.id, 'two_step_codes');
    return { recoveryCodes };
  }

  async turnOff(user: User, password: string) {
    if (this.access.asksTwoStep(user)) throw new BadRequestException('Your workspace asks for two-step sign-in, so it stays on. To move to a new phone, ask an admin to reset it.');
    await this.checkPassword(user, password);
    await this.mfa.disable(user.id);
    await this.audit(user, user.id, 'two_step_off');
  }

  /** For someone who lost their phone and their recovery codes: off, and signed out everywhere. */
  async reset(actor: User, userId: string) {
    if (!(await this.isOn(userId))) throw new BadRequestException('They don’t have two-step sign-in');
    await this.mfa.disable(userId);
    await this.signIns.signOutEverywhere(userId);
    await this.audit(actor, userId, 'two_step_reset');
  }

  private async checkPassword(user: User, password: string) {
    if (!(await this.credentials.verify(user.email, password))) throw new BadRequestException('The password is wrong');
  }

  private audit(actor: User, userId: string, action: string) {
    return this.db.insert(auditLog).values({ orgId: orgId(), entityType: 'user', entityId: userId, actorId: actor.id, action, changes: {} });
  }
}
