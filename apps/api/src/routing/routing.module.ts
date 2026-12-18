import { Module } from '@nestjs/common';
import { AssignmentService } from './assignment.service.js';
import { RoutingController } from './routing.controller.js';
import { RoutingPolicy } from './routing.policy.js';
import { RoutingService } from './routing.service.js';

@Module({
  controllers: [RoutingController],
  providers: [RoutingService, AssignmentService, RoutingPolicy],
  exports: [RoutingService, AssignmentService],
})
export class RoutingModule {}
