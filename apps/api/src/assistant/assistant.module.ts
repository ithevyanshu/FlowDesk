import { Module } from '@nestjs/common';
import { createAnthropic } from '@ai-sdk/anthropic';
import { AiModule } from '@nestjs/ai';
import { Authenticate } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { McpModule } from '@nestjs/mcp';
import { KbModule } from '../kb/kb.module.js';
import { AgentSessionsModule } from '../agent-sessions/agent-sessions.module.js';
import { StatusModule } from '../status/status.module.js';
import { TopicsModule } from '../topics/topics.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { UsersModule } from '../users/users.module.js';
import { AgentsService } from './agents.service.js';
import { ApiTokenAuth } from './api-token.auth.js';
import { AgentsController, TokensController, VirtualAgentController } from './assistant.controller.js';
import { FlowDeskTools } from './flowdesk.tools.js';
import { ModelFactory } from './model-factory.js';
import { TokensService } from './tokens.service.js';

@Module({
  imports: [
    TopicsModule,
    StatusModule,
    AgentSessionsModule,
    UsersModule,
    TicketsModule,
    KbModule,
    AiModule.forRoot({
      // Every call names its agent's own model; this one only fills the registry and is never called.
      models: { default: createAnthropic({ apiKey: 'unused' })('claude-haiku-5-5') },
      defaults: { timeout: '60s', retry: { attempts: 2 } },
    }),
    // POST /api/mcp: Streamable HTTP, signed in with a personal access token only (never the session cookie).
    McpModule.forRoot({
      name: 'flowdesk',
      title: 'FlowDesk',
      version: '1.0.0',
      instructions:
        "FlowDesk is an IT service desk. These tools act as the person who made the access token, with their permissions. Search the help articles before raising a ticket, and confirm with the person before raising, commenting on or changing a ticket.",
      path: 'mcp',
      decorators: [Can.Anyone(), Authenticate({ providers: [ApiTokenAuth] })],
    }),
  ],
  controllers: [AgentsController, TokensController, VirtualAgentController],
  providers: [ApiTokenAuth, TokensService, AgentsService, ModelFactory, FlowDeskTools],
})
export class AssistantModule {}
