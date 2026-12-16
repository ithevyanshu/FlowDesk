import { Module } from '@nestjs/common';
import { UserPolicy } from './user.policy.js';
import { UsersRepository } from './users.repository.js';

@Module({
  providers: [UsersRepository, UserPolicy],
  exports: [UsersRepository],
})
export class UsersModule {}
