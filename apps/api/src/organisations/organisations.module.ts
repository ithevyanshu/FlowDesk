import { Module } from '@nestjs/common';
import { HrPeopleModule } from '../hr/hr-people.module.js';
import { RateLimitsModule } from '../rate-limits/rate-limits.module.js';
import { UsersModule } from '../users/users.module.js';
import { OrganisationsController } from './organisations.controller.js';

@Module({
  imports: [UsersModule, RateLimitsModule, HrPeopleModule],
  controllers: [OrganisationsController],
})
export class OrganisationsModule {}
