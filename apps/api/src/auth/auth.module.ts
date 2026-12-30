import { Module } from '@nestjs/common';
import { HrPeopleModule } from '../hr/hr-people.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { UsersModule } from '../users/users.module.js';
import { UserImportService } from '../users/user-import.service.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleAuthenticationStore } from './drizzle-authentication.store.js';
import { AccountMail } from './account.mail.js';
import { PasswordLinks } from './password-links.js';
import { SessionAuth } from './session-auth.provider.js';
import { UsersController } from '../users/users.controller.js';
import { TwoStepController } from './two-step.controller.js';
import { TwoStepService } from './two-step.service.js';
import './auth-types.js';

@Module({
  imports: [UsersModule, RoutingModule, HrPeopleModule],
  controllers: [AuthController, TwoStepController, UsersController],
  providers: [SessionAuth, CredentialsService, DrizzleAuthenticationStore, UserImportService, TwoStepService, AccountMail, PasswordLinks],
  exports: [CredentialsService, TwoStepService, AccountMail],
})
export class AuthModule {}
