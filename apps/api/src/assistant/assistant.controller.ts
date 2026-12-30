import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { Request } from 'express';
import { z } from 'zod';
import { AI_PROVIDERS } from '../database/schema.js';
import type { User } from '../users/user.js';
import { AgentsService } from './agents.service.js';
import {
  agentActionSchema,
  type AgentActionDto,
  chatSchema,
  createAgentSchema,
  createTokenSchema,
  updateAgentSchema,
  type ChatDto,
  type CreateAgentDto,
  type CreateTokenDto,
  type UpdateAgentDto,
  updateVirtualAgentSchema,
  type UpdateVirtualAgentDto,
} from './assistant.schemas.js';
import { TOOLS } from './flowdesk.tools.js';
import { appUrl } from './links.js';
import { SUGGESTED_MODELS } from './model-factory.js';
import { TokensService } from './tokens.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

const idSchema = z.uuid();

/** AI agents: admins manage them; everyone chats with the ones shown to them. */
@Controller('agents')
@Can.Anyone()
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  /** What the agent form offers: providers, suggested models, and the tools. */
  @Get('options')
  options() {
    return {
      providers: AI_PROVIDERS.map((p) => ({ id: p, models: SUGGESTED_MODELS[p] })),
      tools: Object.entries(TOOLS).map(([id, t]) => ({ id, ...t })),
      keysStorable: Buffer.from(process.env.SECRETS_KEY ?? '', 'base64').length === 32,
    };
  }

  @Get('available')
  available(@CurrentUser() user: User) {
    return this.agents.available(user);
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.agents.list(user);
  }

  @Post()
  create(@CurrentUser() user: User, @Body({ schema: createAgentSchema }) body: CreateAgentDto) {
    return this.agents.create(user, body);
  }

  @Get(':id')
  get(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.agents.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: updateAgentSchema }) body: UpdateAgentDto) {
    return this.agents.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.agents.remove(user, id);
  }

  @Post(':id/check')
  @HttpCode(200)
  check(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.agents.check(user, id);
  }

  @Post(':id/chat')
  @RateLimit('ai')
  @HttpCode(200)
  chat(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: chatSchema }) body: ChatDto, @Req() req: Request) {
    return this.agents.chat(user, id, body, req);
  }

  /** Does a change the agent suggested, as the person who clicked it. */
  @Post(':id/actions')
  @RateLimit('ai')
  @HttpCode(200)
  act(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: agentActionSchema }) body: AgentActionDto, @Req() req: Request) {
    return this.agents.act(user, id, body, req);
  }
}

/** The portal's AgentDesk: everyone reads it, admins set it up. */
@Controller('virtual-agent')
@Can.Anyone()
export class VirtualAgentController {
  constructor(private readonly agents: AgentsService) {}

  @Get()
  get() {
    return this.agents.virtualAgent();
  }

  @Patch()
  update(@CurrentUser() user: User, @Body({ schema: updateVirtualAgentSchema }) body: UpdateVirtualAgentDto) {
    return this.agents.updateVirtualAgent(user, body);
  }
}

/** Each person's own access tokens, for assistants that connect over MCP. */
@Controller('tokens')
@Can.Anyone()
export class TokensController {
  constructor(private readonly tokens: TokensService) {}

  @Get()
  async list(@CurrentUser() user: User) {
    return { mcpUrl: `${appUrl()}/api/mcp`, tokens: await this.tokens.list(user) };
  }

  @Post()
  create(@CurrentUser() user: User, @Body({ schema: createTokenSchema }) body: CreateTokenDto) {
    return this.tokens.create(user, body);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@CurrentUser() user: User, @Param('id', { schema: z.string().max(100) }) id: string) {
    return this.tokens.revoke(user, id);
  }
}
