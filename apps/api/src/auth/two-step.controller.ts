import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { DuringSetup } from './account-guard.js';
import { ownPasswordSchema, twoStepCodeSchema } from './auth.schemas.js';
import { TwoStepService } from './two-step.service.js';

/** Each person's own second step. */
@Controller('me/two-step')
@Can.Anyone()
export class TwoStepController {
  constructor(private readonly twoStep: TwoStepService) {}

  @Get()
  @DuringSetup()
  status(@CurrentUser() user: User) {
    return this.twoStep.status(user);
  }

  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @DuringSetup()
  @RateLimit('signin')
  start(@CurrentUser() user: User, @Body({ schema: ownPasswordSchema }) { password }: { password: string }) {
    return this.twoStep.start(user, password);
  }

  @Post('confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @DuringSetup()
  @RateLimit('signin')
  confirm(@CurrentUser() user: User, @Body({ schema: twoStepCodeSchema }) { code }: { code: string }) {
    return this.twoStep.confirm(user, code);
  }

  /** The old codes stop working. */
  @Post('recovery-codes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Authenticate({ mfa: true })
  @RateLimit('signin')
  codes(@CurrentUser() user: User, @Body({ schema: ownPasswordSchema }) { password }: { password: string }) {
    return this.twoStep.newCodes(user, password);
  }

  @Post('off')
  @HttpCode(204)
  @Authenticate({ mfa: true })
  @RateLimit('signin')
  off(@CurrentUser() user: User, @Body({ schema: ownPasswordSchema }) { password }: { password: string }) {
    return this.twoStep.turnOff(user, password);
  }
}
