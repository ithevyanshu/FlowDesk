import { Module } from '@nestjs/common';
import { HrPeopleModule } from '../hr/hr-people.module.js';
import { RateLimitsModule } from '../rate-limits/rate-limits.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { SignUpService } from './sign-up.service.js';
import { OrganisationsController } from './organisations.controller.js';

@Module({
  imports: [UsersModule, RateLimitsModule, HrPeopleModule, AuthModule],
  controllers: [OrganisationsController],
  providers: [SignUpService],
})
export class OrganisationsModule {}
