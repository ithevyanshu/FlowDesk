import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser, SessionService, SignInService } from '@nestjs/authentication';
import { changePasswordSchema, type ChangePasswordDto } from '../auth/auth.schemas.js';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import { OpenToCustomers } from '../access/customer-access.js';
import { FieldsService } from '../fields/fields.service.js';
import { CredentialsService } from '../auth/credentials.service.js';
import { DuringSetup } from '../auth/account-guard.js';
import { PasswordLinks } from '../auth/password-links.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { orgId } from '../tenancy/tenant.js';
import { hasRole, type User } from './user.js';
import { UserPolicy } from './user.policy.js';
import { checkAccountLimits, checkRolesGiven } from './account-limits.js';
import { UsersRepository } from './users.repository.js';
import { UserImportService } from './user-import.service.js';
import { temporaryPassword } from './user-import.js';
import {
  createUserSchema,
  idSchema,
  importUsersSchema,
  resetPasswordSchema,
  tokenIdSchema,
  type ResetPasswordDto,
  type ImportUsersDto,
  updateUserSchema,
  type CreateUserDto,
  type UpdateUserDto,
  updateMeSchema,
  type UpdateMeDto,
} from './users.schemas.js';
import { HrPeopleService } from '../hr/hr-people.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

const LINKS_ONLY = 'Only an admin sets someone’s password. Email them a link to choose their own instead.';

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
    private readonly passwordLinks: PasswordLinks,
    private readonly twoStep: TwoStepService,
    private readonly sessions: SessionService,
  ) {}

  @Get('me')
  @OpenToCustomers()
  @DuringSetup()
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
  @DuringSetup()
  @HttpCode(200)
  @Can.Anyone()
  @RateLimit('signin')
  async changePassword(@CurrentUser() user: User, @Body({ schema: changePasswordSchema }) body: ChangePasswordDto) {
    if (!(await this.credentialsService.verify(user.email, body.currentPassword))) {
      throw new BadRequestException('The current password is wrong');
    }
    await this.credentialsService.setPassword(user.id, user.id, body.newPassword, { temporary: false });
    // Not a new sign-in: that would ask for the second step again.
    const here = await this.signInService.rotateSession();
    await this.sessions.revokeAll(user.id, { except: here?.session.id });
    return this.accessService.session({ ...user, passwordChangeRequired: false });
  }

  @Get('users')
  @Can(UserPolicy, 'list')
  async list(@CurrentUser() me: User) {
    const [people, records, contacts] = await Promise.all([this.usersRepository.list(), this.hrPeople.recordsOfAccounts(me), this.accessService.can(me, 'contacts', 'read') ? this.usersRepository.contacts() : new Map<string, string>()]);
    return people.map((p) => ({ ...p, employee: records.get(p.id) ?? null, contactId: contacts.get(p.id) ?? null }));
  }

  /** Who a new account could be for. */
  @Get('users/employees-without-account')
  @Can(UserPolicy, 'create')
  employeesWithoutAccount(@CurrentUser() me: User) {
    return this.hrPeople.withoutAccount(me);
  }

  @Post('users')
  @Can(UserPolicy, 'create')
  async create(@CurrentUser() me: User, @Body({ schema: createUserSchema }) body: CreateUserDto) {
    if (body.roles?.some((r) => r !== 'requester')) await this.authorizationService.authorize(UserPolicy, 'setRoles', me);
    checkRolesGiven(me, body.roles);
    if (body.password && !hasRole(me, 'admin')) throw new ForbiddenException(LINKS_ONLY);
    const { custom: input, employee: number, ...account } = body;
    const employee = number ? await this.hrPeople.forNewAccount(me, number, account) : null;
    const custom = this.fields.prepare('users', { values: this.fields.valuesOf('users', account), custom: input, scope: 'create' });
    // With no password to hand over, one nobody has ever seen: they choose theirs from the email.
    const user = await this.credentialsService.register({ ...account, password: account.password ?? temporaryPassword(), temporary: true });
    if (Object.keys(custom).length) await this.usersRepository.update(user.id, { custom });
    if (employee) await this.hrPeople.linkAccount(me, employee.number, user);
    if (!account.password) this.passwordLinks.request(user.email);
    return { ...user, custom, employee: employee && { number: employee.number, name: employee.name }, linkSent: !account.password };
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
    return this.userImportService.import(me, body.csv, body.dryRun, hasRole(me, 'admin') ? body.passwords : 'email');
  }

  /**
   * `temporary` gives them a new password, returned once, and signs them out everywhere. `email` sends
   * them a link instead, and changes nothing until they use it: the only way for someone who isn't an
   * admin, who would otherwise know a password to someone else's account.
   */
  @Post('users/:id/reset-password')
  @HttpCode(200)
  @Can(UserPolicy, 'manage')
  async resetPassword(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: resetPasswordSchema }) { by }: ResetPasswordDto) {
    const person = await this.changeable(me, id);
    if (by === 'email') {
      this.passwordLinks.request(person.email);
      return { sentTo: person.email };
    }
    if (!hasRole(me, 'admin')) throw new ForbiddenException(LINKS_ONLY);
    await this.hrPeople.checkAccountChange(me, id, { password: true });
    const password = temporaryPassword();
    await this.credentialsService.setPassword(me.id, id, password, { temporary: true });
    await this.signInService.signOutEverywhere(id);
    await this.hrPeople.passwordReset(me, id);
    return { temporaryPassword: password };
  }

  /** For whoever helps someone who lost their phone. They sign in with their password, and set it up again. */
  @Post('users/:id/two-step/reset')
  @HttpCode(204)
  @Can(UserPolicy, 'manage')
  async resetTwoStep(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string) {
    if (id === me.id) throw new BadRequestException('Turn off your own on your account page');
    await this.changeable(me, id);
    await this.hrPeople.checkAccountChange(me, id, { password: true });
    await this.twoStep.reset(me, id);
  }

  /** How someone gets in besides their password: a second step, and the tokens their assistants use. */
  @Get('users/:id/sign-in')
  @Can(UserPolicy, 'manage')
  async signInOf(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string) {
    await this.changeable(me, id);
    return { twoStep: await this.twoStep.isOn(id), tokens: await this.credentialsService.tokensOf(id) };
  }

  @Delete('users/:id/tokens/:token')
  @HttpCode(204)
  @Can(UserPolicy, 'manage')
  async revokeToken(@CurrentUser() me: User, @Param('id', { schema: idSchema }) id: string, @Param('token', { schema: tokenIdSchema }) token: string) {
    await this.changeable(me, id);
    if (!(await this.credentialsService.revokeTokens(id, orgId(), me.id, token))) throw new NotFoundException('Token not found');
  }

  /** The person, when this one may change their account. */
  private async changeable(me: User, id: string) {
    const person = await this.usersRepository.update(id, {});
    if (!person) throw new NotFoundException();
    checkAccountLimits(me, person);
    return person;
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
    const person = await this.usersRepository.update(id, {});
    const before = await this.usersRepository.customOf(id);
    if (!person || !before) throw new NotFoundException();
    checkAccountLimits(me, person, changes);
    if (password && !hasRole(me, 'admin')) throw new ForbiddenException(LINKS_ONLY);
    const custom = this.fields.prepare('users', { values: this.fields.valuesOf('users', changes), custom: input, before, scope: 'update' });
    const roles = await this.hrPeople.checkAccountChange(me, id, { ...changes, password });
    const user = await this.usersRepository.update(id, { ...changes, roles, ...(input && { custom }) });
    if (!user) throw new NotFoundException();
    if (password) {
      // A reset: the old password and every session using it stop working.
      await this.credentialsService.setPassword(me.id, id, password, { temporary: true });
      await this.signInService.signOutEverywhere(id);
      await this.hrPeople.passwordReset(me, id);
    }
    return user;
  }
}
