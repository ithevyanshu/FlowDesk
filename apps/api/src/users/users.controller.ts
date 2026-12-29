import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser, SignInService } from '@nestjs/authentication';
import { changePasswordSchema, type ChangePasswordDto } from '../auth/auth.schemas.js';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import { OpenToCustomers } from '../access/customer-access.js';
import { FieldsService } from '../fields/fields.service.js';
import { CredentialsService } from '../auth/credentials.service.js';
import type { User } from './user.js';
import { UserPolicy } from './user.policy.js';
import { UsersRepository } from './users.repository.js';
import { UserImportService } from './user-import.service.js';
import { temporaryPassword } from './user-import.js';
import {
  createUserSchema,
  idSchema,
  importUsersSchema,
  type ImportUsersDto,
  updateUserSchema,
  type CreateUserDto,
  type UpdateUserDto,
  updateMeSchema,
  type UpdateMeDto,
} from './users.schemas.js';
import { HrPeopleService } from '../hr/hr-people.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

@Controller()
export class UsersController {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly credentialsService: CredentialsService,
    private readonly signInService: SignInService,
    private readonly userImportService: UserImportService,
    private readonly accessService: AccessService,
    private readonly authorizationService: AuthorizationService,
    private readonly fields: FieldsService,
    private readonly hrPeople: HrPeopleService,
  ) {}

  @Get('me')
  @OpenToCustomers()
  @Can.Anyone()
  me(@CurrentUser() user: User) {
    return this.accessService.session(user);
  }

  /** Each person sets their own availability: shown to the desk when assigning work. */
  @Patch('me')
  @Can.Anyone()
  async updateMe(@CurrentUser() user: User, @Body({ schema: updateMeSchema }) body: UpdateMeDto) {
    const updated = await this.usersRepository.update(user.id, { availability: body.availability });
    return { ...updated, access: this.accessService.summaryFor(user), hrEnabled: this.accessService.usesHr(user) };
  }

  /**
   * Changes the caller's own password. Every other session ends: a password someone else
   * knew (the admin's temporary one, or a leaked one) stops working everywhere at once.
   */
  @Post('me/password')
  @OpenToCustomers()
  @HttpCode(200)
  @Can.Anyone()
  @RateLimit('signin')
  async changePassword(@CurrentUser() user: User, @Body({ schema: changePasswordSchema }) body: ChangePasswordDto) {
    if (!(await this.credentialsService.verify(user.email, body.currentPassword))) {
      throw new BadRequestException('The current password is wrong');
    }
    await this.credentialsService.setPassword(user.id, body.newPassword, { temporary: false });
    await this.signInService.signOutEverywhere(user.id);
    await this.signInService.signIn(user.id, { method: 'password' });
    return this.accessService.session({ ...user, passwordChangeRequired: false });
  }

  @Get('users')
  @Can(UserPolicy, 'list')
  list() {
    return this.usersRepository.list();
  }

  @Post('users')
  @Can(UserPolicy, 'create')
  async create(@CurrentUser() me: User, @Body({ schema: createUserSchema }) body: CreateUserDto) {
    if (body.roles?.some((r) => r !== 'requester')) await this.authorizationService.authorize(UserPolicy, 'setRoles', me);
    const { custom: input, ...account } = body;
    const custom = this.fields.prepare('users', { values: this.fields.valuesOf('users', account), custom: input, scope: 'create' });
    const user = await this.credentialsService.register({ ...account, temporary: true });
    if (Object.keys(custom).length) await this.usersRepository.update(user.id, { custom });
    return { ...user, custom };
  }

  /**
   * Creates accounts from a CSV file, all or none. Each new person gets a temporary
   * password, returned once here for the admin to hand over; they choose their own at sign-in.
   */
  @Post('users/import')
  @HttpCode(200)
  @Can(UserPolicy, 'create')
  async import(@CurrentUser() me: User, @Body({ schema: importUsersSchema }) body: ImportUsersDto) {
    // A file sets everyone's roles, so it needs the right to give roles as well.
    await this.authorizationService.authorize(UserPolicy, 'setRoles', me);
    const actorId = me.id;
    return this.userImportService.import(actorId, body.csv, body.dryRun);
  }

  /** Gives a user a new temporary password, returned once, and signs them out everywhere. */
  @Post('users/:id/reset-password')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  async resetPassword(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string) {
    if (!(await this.usersRepository.update(id, {}))) throw new NotFoundException();
    await this.hrPeople.checkAccountChange(me, id, { password: true });
    const password = temporaryPassword();
    await this.credentialsService.setPassword(id, password, { temporary: true });
    await this.signInService.signOutEverywhere(id);
    await this.hrPeople.passwordReset(me, id);
    return { temporaryPassword: password };
  }

  @Patch('users/:id')
  @Can(UserPolicy, 'manage')
  async update(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateUserSchema }) body: UpdateUserDto) {
    const { password, custom: input, ...changes } = body;
    if (changes.roles) await this.authorizationService.authorize(UserPolicy, 'setRoles', me);
    // Admins may change their own roles, but the workspace keeps at least one admin.
    if (changes.roles && id === me.id && me.roles.includes('admin') && !changes.roles.includes('admin') && !(await this.usersRepository.otherActiveAdmins(me.id))) {
      throw new BadRequestException('You’re the only admin here. Make someone else an admin first, then remove it from yourself.');
    }
    const before = await this.usersRepository.customOf(id);
    if (!before) throw new NotFoundException();
    const custom = this.fields.prepare('users', { values: this.fields.valuesOf('users', changes), custom: input, before, scope: 'update' });
    const roles = await this.hrPeople.checkAccountChange(me, id, { ...changes, password });
    const user = await this.usersRepository.update(id, { ...changes, roles, ...(input && { custom }) });
    if (!user) throw new NotFoundException();
    if (password) {
      // A reset: the old password and every session using it stop working.
      await this.credentialsService.setPassword(id, password, { temporary: true });
      await this.signInService.signOutEverywhere(id);
      await this.hrPeople.passwordReset(me, id);
    }
    return user;
  }
}
