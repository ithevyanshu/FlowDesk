import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { User } from '../users/user.js';
import { AgentSessionsService } from './agent-sessions.service.js';

const idSchema = z.uuid();

/** Admins read the record of AI agent sessions; each person ends their own. */
@Controller('agent-sessions')
@Can.Anyone()
export class AgentSessionsController {
  constructor(private readonly sessions: AgentSessionsService) {}

  @Get()
  list(@CurrentUser() user: User) {
    return this.sessions.list(user);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.sessions.get(user, id);
  }

  @Post(':id/end')
  @HttpCode(204)
  end(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.sessions.end(user, id);
  }
}
