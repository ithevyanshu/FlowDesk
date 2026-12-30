import { AccessService } from '../access/access.service.js';
import { BadRequestException, Body, Controller, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { PasswordResetService, Public, SignInService } from '@nestjs/authentication';
import { setOrg } from '../tenancy/tenant.js';
import { UsersRepository } from '../users/users.repository.js';
import { forgotPasswordSchema, resetPasswordSchema, secondStepSchema, signInSchema, type ResetPasswordDto, type SignInDto } from './auth.schemas.js';
import { PasswordLinks } from './password-links.js';
import { TwoStepService } from './two-step.service.js';
import { CredentialsService } from './credentials.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly signInService: SignInService,
    private readonly accessService: AccessService,
    private readonly twoStep: TwoStepService,
    private readonly links: PasswordLinks,
    private readonly resets: PasswordResetService,
    private readonly users: UsersRepository,
  ) {}

  /** Limited per address and email (SIGNIN_LIMIT a minute), so passwords can't be guessed at speed. */
  @Post('sign-in')
  @HttpCode(200)
  @RateLimit('signin')
  async signIn(@Body({ schema: signInSchema }) body: SignInDto) {
    const user = await this.credentialsService.verify(body.email, body.password);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.twoStep.checkCanAsk(user.id);
    const { session } = await this.signInService.signIn(user.id, { method: 'password' });
    // The password was right and there's a second step: until the code comes, the cookie opens nothing.
    if (session.mfa === 'pending') return { twoStep: true };
    setOrg(user.orgId);
    return this.accessService.session({ ...user, twoStepRequired: this.accessService.asksTwoStep(user) });
  }

  /** The second step: a code from the app, or a recovery code. Five wrong ones in 15 minutes and none works for a while. */
  @Post('two-step')
  @HttpCode(200)
  @RateLimit('signin')
  async secondStep(@Body({ schema: secondStepSchema }) { code }: { code: string }) {
    const digits = code.replace(/\s/g, '');
    const done = await this.signInService.completeMfa(/^\d{6}$/.test(digits) ? { code: digits } : { recoveryCode: code });
    const user = done && (await this.users.findById(done.session.userId));
    if (!user) throw new UnauthorizedException('That code isn’t right. Try the next one. After five wrong codes, wait 15 minutes.');
    setOrg(user.orgId);
    return this.accessService.session(user);
  }

  /** Emails a link, if the address has an account. The answer is the same either way. */
  @Post('forgot-password')
  @HttpCode(202)
  @RateLimit('signin')
  forgotPassword(@Body({ schema: forgotPasswordSchema }) { email }: { email: string }) {
    this.links.request(email);
    return { sent: true };
  }

  /** Every session of theirs ends; they sign in with the new password. */
  @Post('reset-password')
  @HttpCode(200)
  @RateLimit('signin')
  async resetPassword(@Body({ schema: resetPasswordSchema }) { token, password }: ResetPasswordDto) {
    if (!(await this.resets.reset(token, password))) throw new BadRequestException('This link was used already, or is more than a day old. Ask for a new one.');
    return { done: true };
  }

  /** Ends this browser's session and clears the cookie. */
  @Post('sign-out')
  @HttpCode(204)
  async signOut() {
    if (!(await this.signInService.signOut())) {
      throw new UnauthorizedException();
    }
  }
}
