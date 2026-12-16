import { Module } from '@nestjs/common';
import { RoutingController } from './routing.controller.js';
import { RoutingPolicy } from './routing.policy.js';
import { RoutingService } from './routing.service.js';

@Module({
  controllers: [RoutingController],
  providers: [RoutingService, RoutingPolicy],
  exports: [RoutingService],
})
export class RoutingModule {}
