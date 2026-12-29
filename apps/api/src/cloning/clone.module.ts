import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { CloneController } from './clone.controller.js';
import { ClonePolicy } from './clone.policy.js';
import { CloneService } from './clone.service.js';
import { CloneRefreshService } from './refresh.service.js';

/** Cloning: a whole workspace to a file, and from a file into a new workspace (docs/design/instance-transfer.md). */
@Module({
  imports: [AccessModule, FieldsModule],
  controllers: [CloneController],
  providers: [CloneService, CloneRefreshService, ClonePolicy],
  exports: [CloneService, CloneRefreshService],
})
export class CloneModule {}
