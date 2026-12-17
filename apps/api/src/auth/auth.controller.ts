import { AccessService } from '../access/access.service.js';
import { Body, Controller, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Public, SignInService } from '@nestjs/authentication';
import { setOrg } from '../tenancy/tenant.js';
import { signInSchema, type SignInDto } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly signInService: SignInService,
    private readonly accessService: AccessService,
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
    await this.signInService.signIn(user.id, { method: 'password' });
    setOrg(user.orgId);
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
