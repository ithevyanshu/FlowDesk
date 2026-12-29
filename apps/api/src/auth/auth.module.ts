import { Module } from '@nestjs/common';
import { HrPeopleModule } from '../hr/hr-people.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { UsersModule } from '../users/users.module.js';
import { UserImportService } from '../users/user-import.service.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleAuthenticationStore } from './drizzle-authentication.store.js';
import { SessionAuth } from './session-auth.provider.js';
import { UsersController } from '../users/users.controller.js';
import './auth-types.js';

@Module({
  imports: [UsersModule, RoutingModule, HrPeopleModule],
  controllers: [AuthController, UsersController],
  providers: [SessionAuth, CredentialsService, DrizzleAuthenticationStore, UserImportService],
  exports: [CredentialsService],
})
export class AuthModule {}
