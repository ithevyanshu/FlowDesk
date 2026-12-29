import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import type { Response } from 'express';
import { CloneModule } from '../cloning/clone.module.js';
import { ConfigSetsModule } from '../config-sets/config-sets.module.js';
import { ConnectionsController, PullKeysController } from './connections.controller.js';
import { ConnectionsPolicy } from './connections.policy.js';
import { ConnectionsService } from './connections.service.js';
import { PULL_HEADER, PullClient } from './pull.client.js';
import { PullController } from './pull.controller.js';
import { PullKeysService } from './pull-keys.service.js';

/** Pulling config sets and clones straight from another FlowDesk, instead of carrying files (docs/design/instance-transfer.md). */
@Module({
  imports: [CloneModule, ConfigSetsModule],
  controllers: [PullController, PullKeysController, ConnectionsController],
  providers: [ConnectionsService, PullKeysService, PullClient, ConnectionsPolicy],
})
export class ConnectionsModule implements NestModule {
  /** On every answer, refusals and rate limits included: the side that pulls passes on only what a FlowDesk says. */
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((_req: unknown, res: Response, next: () => void) => {
        res.setHeader(PULL_HEADER, '1');
        next();
      })
      .forRoutes(PullController);
  }
}
