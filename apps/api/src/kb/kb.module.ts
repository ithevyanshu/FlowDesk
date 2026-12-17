import { Module } from '@nestjs/common';
import { KbController } from './kb.controller.js';
import { KbPolicy } from './kb.policy.js';
import { KbService } from './kb.service.js';

@Module({
  controllers: [KbController],
  providers: [KbService, KbPolicy],
  exports: [KbService],
})
export class KbModule {}
