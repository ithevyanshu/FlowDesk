import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { OrganisationsController } from './organisations.controller.js';

@Module({
  imports: [UsersModule],
  controllers: [OrganisationsController],
})
export class OrganisationsModule {}
