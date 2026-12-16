import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleAuthenticationStore } from './drizzle-authentication.store.js';
import { SessionAuth } from './session-auth.provider.js';
import { UsersController } from '../users/users.controller.js';
import './auth-types.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController, UsersController],
  providers: [SessionAuth, CredentialsService, DrizzleAuthenticationStore],
  exports: [CredentialsService],
})
export class AuthModule {}
