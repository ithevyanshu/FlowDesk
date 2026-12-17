import { Module } from '@nestjs/common';
import { RateLimitsModule } from '../rate-limits/rate-limits.module.js';
import { UsersModule } from '../users/users.module.js';
import { OrganisationsController } from './organisations.controller.js';

@Module({
  imports: [UsersModule, RateLimitsModule],
  controllers: [OrganisationsController],
})
export class OrganisationsModule {}
