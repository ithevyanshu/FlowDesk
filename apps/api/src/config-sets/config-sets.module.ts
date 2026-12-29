import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { ConfigSetsController } from './config-sets.controller.js';
import { ConfigSetsPolicy } from './config-sets.policy.js';
import { ConfigSetsService } from './config-sets.service.js';

/** Config sets: setup changes recorded as admins make them, moved to another instance as a file (docs/design/instance-transfer.md). */
@Module({
  imports: [AccessModule, FieldsModule],
  controllers: [ConfigSetsController],
  providers: [ConfigSetsService, ConfigSetsPolicy],
  exports: [ConfigSetsService],
})
export class ConfigSetsModule {}
