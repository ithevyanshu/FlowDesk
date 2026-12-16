import { Body, Controller, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { CredentialsService } from '../auth/credentials.service.js';
import type { User } from './user.js';
import { UserPolicy } from './user.policy.js';
import { UsersRepository } from './users.repository.js';
import {
  createUserSchema,
  idSchema,
  updateUserSchema,
  type CreateUserDto,
  type UpdateUserDto,
} from './users.schemas.js';

@Controller()
export class UsersController {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly credentialsService: CredentialsService,
  ) {}

  @Get('me')
  @Can.Anyone()
  me(@CurrentUser() user: User) {
    return user;
  }

  @Get('users')
  @Can(UserPolicy, 'list')
  list() {
    return this.usersRepository.list();
  }

  @Post('users')
  @Can(UserPolicy, 'manage')
  create(@Body({ schema: createUserSchema }) body: CreateUserDto) {
    return this.credentialsService.register(body);
  }

  @Patch('users/:id')
  @Can(UserPolicy, 'manage')
  async update(@Param('id', { schema: idSchema }) id: string, @Body({ schema: updateUserSchema }) body: UpdateUserDto) {
    const { password, ...changes } = body;
    const user = await this.usersRepository.update(id, changes);
    if (!user) throw new NotFoundException();
    if (password) await this.credentialsService.setPassword(id, password);
    return user;
  }
}
