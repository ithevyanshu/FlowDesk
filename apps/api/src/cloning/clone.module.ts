import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AccessModule } from '../access/access.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { HrPeopleModule } from '../hr/hr-people.module.js';
import { CloneController } from './clone.controller.js';
import {
  CLONE_BACKUPS_QUEUE,
  CloneBackupsProcessor,
  CloneBackupsScheduler,
} from './clone.jobs.js';
import { ClonePolicy } from './clone.policy.js';
import { CloneService } from './clone.service.js';
import { CloneRefreshService } from './refresh.service.js';

/** Cloning: a whole workspace to a file, and from a file into a new workspace (docs/design/instance-transfer.md). */
@Module({
  imports: [
    AccessModule,
    FieldsModule,
    HrPeopleModule,
    BullModule.registerQueue({ name: CLONE_BACKUPS_QUEUE }),
  ],
  controllers: [CloneController],
  providers: [
    CloneService,
    CloneRefreshService,
    ClonePolicy,
    CloneBackupsProcessor,
    CloneBackupsScheduler,
  ],
  exports: [CloneService, CloneRefreshService],
})
export class CloneModule {}
