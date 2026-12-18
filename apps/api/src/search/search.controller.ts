import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { User } from '../users/user.js';
import { SearchService } from './search.service.js';

const searchSchema = z.object({
  q: z.string().trim().min(1).max(200),
  /** Per type: a few for the top bar's dropdown, more for the results page. */
  limit: z.coerce.number().int().min(1).max(50).default(5),
});

/** Every signed-in person searches; each table answers only with what they may see. */
@Controller('search')
@Can.Anyone()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  find(@CurrentUser() user: User, @Query({ schema: searchSchema }) query: z.infer<typeof searchSchema>) {
    return this.search.search(user, query.q, query.limit);
  }

  /** The record a Sys ID names, and the page that opens it. */
  @Get('sys-id/:id')
  lookup(@CurrentUser() user: User, @Param('id', { schema: z.string().max(64) }) id: string) {
    return this.search.lookup(user, id);
  }
}
