import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { OpenToCustomers } from '../access/customer-access.js';
import type { User } from '../users/user.js';
import { KbPolicy } from './kb.policy.js';
import {
  createArticleSchema,
  listArticlesSchema,
  slugSchema,
  updateArticleSchema,
  type CreateArticleDto,
  type ListArticlesQuery,
  type UpdateArticleDto,
} from './kb.schemas.js';
import { KbService } from './kb.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

@Controller('kb/articles')
export class KbController {
  constructor(private readonly kbService: KbService) {}

  /** Search and browse. Requesters get published articles only. */
  @Get()
  @OpenToCustomers()
  @Can.Anyone()
  list(@CurrentUser() user: User, @Query({ schema: listArticlesSchema }) query: ListArticlesQuery) {
    return this.kbService.list(user, query);
  }

  /** Read access is checked in the service: a draft looks missing to a requester. */
  @Get(':slug')
  @OpenToCustomers()
  @Can.Anyone()
  get(@CurrentUser() user: User, @Param('slug', { schema: slugSchema }) slug: string) {
    return this.kbService.get(user, slug);
  }

  @Post()
  @RateLimit('records')
  @Can(KbPolicy, 'create')
  create(@CurrentUser() user: User, @Body({ schema: createArticleSchema }) body: CreateArticleDto) {
    return this.kbService.create(user, body);
  }

  @Patch(':slug')
  @Can(KbPolicy, 'write')
  update(
    @CurrentUser() user: User,
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: updateArticleSchema }) body: UpdateArticleDto,
  ) {
    return this.kbService.update(user, slug, body);
  }
}
