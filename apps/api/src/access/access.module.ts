import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessController } from './access.controller.js';
import { AccessPolicy } from './access.policy.js';
import { AccessService } from './access.service.js';
import { AccountGuard } from '../auth/account-guard.js';
import { CustomerGuard } from './customer-access.js';

/** Global: every feature's policy asks AccessService how far a role reaches into its table. */
@Global()
@Module({
  controllers: [AccessController],
  providers: [AccessService, AccessPolicy, { provide: APP_GUARD, useClass: AccountGuard }, { provide: APP_GUARD, useClass: CustomerGuard }],
  exports: [AccessService],
})
export class AccessModule {}
