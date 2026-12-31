import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { EmployeeImportService } from './employee-import.service.js';
import { EmployeesService } from './employees.service.js';
import { HrPeopleService } from './hr-people.service.js';
import { HrPolicy } from './hr.policy.js';
import {
  correctionSchema,
  createEmployeeSchema,
  decideSchema,
  departmentSchema,
  employeeRefSchema,
  fromAccountsSchema,
  idSchema,
  importEmployeesSchema,
  listCorrectionsSchema,
  listEmployeesSchema,
  updateEmployeeSchema,
  type CorrectionDto,
  type CreateEmployeeDto,
  type DecideDto,
  type DepartmentDto,
  type FromAccountsDto,
  type ImportEmployeesDto,
  type ListCorrectionsQuery,
  type ListEmployeesQuery,
  type UpdateEmployeeDto,
} from './hr.schemas.js';
import { LeaversService } from './people-moves/leavers.service.js';
import { privateSchema, type PrivateDetails } from './private-details.js';

/**
 * `use` is everyone inside, and EmployeesService decides how much of a record they get;
 * `manage` is HR people only. Every route here is tried by the others in test/hr.e2e-spec.ts.
 */
@Controller('hr')
export class HrController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly importer: EmployeeImportService,
    private readonly people: HrPeopleService,
    private readonly leavers: LeaversService,
  ) {}

  @Get('me')
  @Can(HrPolicy, 'use')
  me(@CurrentUser() user: User) {
    return this.employees.me(user);
  }

  @Get('employees')
  @Can(HrPolicy, 'use')
  findAll(@CurrentUser() user: User, @Query({ schema: listEmployeesSchema }) query: ListEmployeesQuery) {
    return this.employees.findAll(user, query);
  }

  @Post('employees')
  @Can(HrPolicy, 'manage')
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createEmployeeSchema }) body: CreateEmployeeDto) {
    return this.employees.create(user, body);
  }

  @Post('employees/import')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  import(@CurrentUser() user: User, @Body({ schema: importEmployeesSchema }) body: ImportEmployeesDto) {
    return this.importer.import(user, body.csv, body.dryRun);
  }

  /** Records for people who have an account and no record yet. */
  @Post('employees/from-accounts')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  @RateLimit('records')
  fromAccounts(@CurrentUser() user: User, @Body({ schema: fromAccountsSchema }) body: FromAccountsDto) {
    return this.employees.createFromAccounts(user, body.userIds);
  }

  @Get('employees/:ref')
  @Can(HrPolicy, 'use')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.employees.findOne(user, ref);
  }

  @Patch('employees/:ref')
  @Can(HrPolicy, 'manage')
  update(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Body({ schema: updateEmployeeSchema }) body: UpdateEmployeeDto) {
    return this.leavers.update(user, ref, body);
  }

  @Get('employees/:ref/private')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  privateDetails(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.employees.privateDetails(user, ref);
  }

  @Patch('employees/:ref/private')
  @Can(HrPolicy, 'manage')
  updatePrivate(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Body({ schema: privateSchema }) body: PrivateDetails) {
    return this.employees.updatePrivate(user, ref, body);
  }

  @Get('employees/:ref/assets')
  @Can(HrPolicy, 'use')
  assets(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.employees.assets(user, ref);
  }

  @Get('employees/:ref/log')
  @Can(HrPolicy, 'use')
  log(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.employees.log(user, ref);
  }

  @Get('chart')
  @Can(HrPolicy, 'use')
  chart() {
    return this.employees.chart();
  }

  @Get('departments')
  @Can(HrPolicy, 'use')
  departments() {
    return this.employees.departments();
  }

  @Post('departments')
  @Can(HrPolicy, 'manage')
  addDepartment(@CurrentUser() user: User, @Body({ schema: departmentSchema }) body: DepartmentDto) {
    return this.employees.addDepartment(user, body);
  }

  @Patch('departments/:id')
  @Can(HrPolicy, 'manage')
  renameDepartment(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: departmentSchema }) body: DepartmentDto) {
    return this.employees.renameDepartment(user, id, body);
  }

  @Delete('departments/:id')
  @HttpCode(204)
  @Can(HrPolicy, 'manage')
  removeDepartment(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.employees.removeDepartment(user, id);
  }

  @Get('me/corrections')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  myCorrections(@CurrentUser() user: User) {
    return this.employees.myCorrections(user);
  }

  @Post('me/corrections')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  suggest(@CurrentUser() user: User, @Body({ schema: correctionSchema }) body: CorrectionDto) {
    return this.employees.suggest(user, body.message);
  }

  @Get('corrections')
  @Can(HrPolicy, 'manage')
  @Header('Cache-Control', 'no-store')
  corrections(@Query({ schema: listCorrectionsSchema }) query: ListCorrectionsQuery) {
    return this.employees.correctionsIn(query.state);
  }

  @Patch('corrections/:id')
  @Can(HrPolicy, 'manage')
  decide(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: decideSchema }) body: DecideDto) {
    return this.employees.decide(user, id, body);
  }

  /** Accounts to link employees to, or to give the hr role. */
  @Get('accounts')
  @Can(HrPolicy, 'manage')
  accounts() {
    return this.employees.accounts();
  }

  @Get('people')
  @Can(HrPolicy, 'manage')
  holders() {
    return this.people.holders();
  }

  @Put('people/:id')
  @Can(HrPolicy, 'manage')
  give(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.people.give(user, id);
  }

  @Delete('people/:id')
  @Can(HrPolicy, 'manage')
  take(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.people.take(user, id);
  }

  @Get('log')
  @Can(HrPolicy, 'manage')
  setupLog() {
    return this.employees.setupLog();
  }
}
