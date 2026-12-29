import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { DealPolicy } from './crm.policies.js';
import { DealStagesService } from './deal-stages.service.js';
import {
  createDealSchema,
  createStageSchema,
  dealRefSchema,
  dealSummarySchema,
  listDealsSchema,
  stageIdSchema,
  stageOrderSchema,
  updateDealSchema,
  updateStageSchema,
  type CreateDealDto,
  type CreateStageDto,
  type DealSummaryQuery,
  type ListDealsQuery,
  type StageOrderDto,
  type UpdateDealDto,
  type UpdateStageDto,
} from './deals.schemas.js';
import { DealsService } from './deals.service.js';

/** DealsService checks which deals a person may see and change. */
@Controller('deals')
@Can(DealPolicy, 'read')
export class DealsController {
  constructor(private readonly deals: DealsService) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createDealSchema }) body: CreateDealDto) {
    return this.deals.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listDealsSchema }) query: ListDealsQuery) {
    return this.deals.findAll(user, query);
  }

  /** Deals and their value per stage, under the list's own filters. */
  @Get('summary')
  summary(@CurrentUser() user: User, @Query({ schema: dealSummarySchema }) query: DealSummaryQuery) {
    return this.deals.summary(user, query);
  }

  /** Pipeline, this quarter's forecast, the win rate and the deals gone quiet. */
  @Get('figures')
  figures(@CurrentUser() user: User) {
    return this.deals.figures(user);
  }

  @Get('owners')
  owners(@CurrentUser() user: User) {
    return this.deals.owners(user);
  }

  @Get(':ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: dealRefSchema }) ref: string) {
    return this.deals.findOne(user, ref);
  }

  @Patch(':ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: dealRefSchema }) ref: string, @Body({ schema: updateDealSchema }) body: UpdateDealDto) {
    return this.deals.update(user, ref, body);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: dealRefSchema }) ref: string) {
    return this.deals.activity(user, ref);
  }
}

/** The pipeline's stages. DealStagesService lets only admins change them. Each change answers with the whole list. */
@Controller('deal-stages')
@Can(DealPolicy, 'read')
export class DealStagesController {
  constructor(private readonly stages: DealStagesService) {}

  @Get()
  findAll(@CurrentUser() user: User) {
    return this.stages.findAll(user);
  }

  @Post()
  create(@CurrentUser() user: User, @Body({ schema: createStageSchema }) body: CreateStageDto) {
    return this.stages.create(user, body);
  }

  @Put('order')
  reorder(@CurrentUser() user: User, @Body({ schema: stageOrderSchema }) body: StageOrderDto) {
    return this.stages.reorder(user, body.ids);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: stageIdSchema }) id: string, @Body({ schema: updateStageSchema }) body: UpdateStageDto) {
    return this.stages.update(user, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: User, @Param('id', { schema: stageIdSchema }) id: string) {
    return this.stages.remove(user, id);
  }
}
