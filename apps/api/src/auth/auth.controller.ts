import { AccessService } from '../access/access.service.js';
import { Body, Controller, ForbiddenException, HttpCode, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Public, SignInService } from '@nestjs/authentication';
import { signInSchema, signUpSchema, type SignInDto, type SignUpDto } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly signInService: SignInService,
    private readonly accessService: AccessService,
  ) {}

  /** Self-service requester accounts; off unless ALLOW_SIGNUP=true. */
  @Post('sign-up')
  async signUp(@Body({ schema: signUpSchema }) body: SignUpDto) {
    if (process.env.ALLOW_SIGNUP !== 'true') {
      throw new ForbiddenException('Sign-up is disabled; ask an administrator for an account');
    }
    const user = await this.credentialsService.register({ ...body, roles: ['requester'] });
    await this.signInService.signIn(user.id, { method: 'password' });
    return { ...user, access: this.accessService.summaryFor(user) };
  }

  /** Limited per address and email (SIGNIN_LIMIT a minute), so passwords can't be guessed at speed. */
  @Post('sign-in')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  async signIn(@Body({ schema: signInSchema }) body: SignInDto) {
    const user = await this.credentialsService.verify(body.email, body.password);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.signInService.signIn(user.id, { method: 'password' });
    return { ...user, access: this.accessService.summaryFor(user) };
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
