import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { CompaniesService } from './companies.service.js';
import { CompanyPolicy } from './crm.policies.js';
import {
  companyRefSchema,
  createCompanySchema,
  listCompaniesSchema,
  similarCompaniesSchema,
  updateCompanySchema,
  type CreateCompanyDto,
  type ListCompaniesQuery,
  type SimilarCompaniesQuery,
  type UpdateCompanyDto,
} from './crm.schemas.js';

/** CompaniesService checks writes. */
@Controller('companies')
@Can(CompanyPolicy, 'read')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createCompanySchema }) body: CreateCompanyDto) {
    return this.companies.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listCompaniesSchema }) query: ListCompaniesQuery) {
    return this.companies.findAll(user, query);
  }

  /** Companies with this name or one of these domains already, for a form to warn about. */
  @Get('similar')
  similar(@CurrentUser() user: User, @Query({ schema: similarCompaniesSchema }) query: SimilarCompaniesQuery) {
    return this.companies.similar(user, query);
  }

  @Get(':ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: companyRefSchema }) ref: string) {
    return this.companies.findOne(user, ref);
  }

  @Patch(':ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: companyRefSchema }) ref: string, @Body({ schema: updateCompanySchema }) body: UpdateCompanyDto) {
    return this.companies.update(user, ref, body);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: companyRefSchema }) ref: string) {
    return this.companies.activity(user, ref);
  }
}
