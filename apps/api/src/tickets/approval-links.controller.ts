import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { ApprovalLinksService } from './approval-links.service.js';

const token = { schema: z.string().regex(/^[\w-]{20,200}$/) };
const decideSchema = z.object({ comment: z.string().trim().max(2000).optional() }).strict();

/** The buttons in approval emails. Public: the signed token says who decides what. */
@Public()
@Controller('approval-links')
export class ApprovalLinksController {
  constructor(private readonly links: ApprovalLinksService) {}

  /** Shows the request. Never decides, whoever opens it. */
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @RateLimit('links')
  view(@Param('token', token) value: string) {
    return this.links.view(value);
  }

  @Post(':token')
  @HttpCode(200)
  @RateLimit('links')
  decide(@Param('token', token) value: string, @Body({ schema: decideSchema }) body: { comment?: string }) {
    return this.links.decide(value, body.comment);
  }
}
