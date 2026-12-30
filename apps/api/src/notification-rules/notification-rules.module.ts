import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module.js';
import { ChangesModule } from '../changes/changes.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { UsersModule } from '../users/users.module.js';
import { InboxService } from './inbox.service.js';
import { RuleActor } from './rule-actions.service.js';
import { RuleRecords } from './rule-records.service.js';
import { RuleRunner } from './rule-runner.service.js';
import { InboxController, RulesController } from './rules.controller.js';
import { RuleJobs, RuleJobScheduler, RULES_QUEUE } from './rules.jobs.js';
import { RulesPolicy } from './rules.policy.js';
import { RulesService } from './rules.service.js';

/** Condition-based notifications: rules, the check that runs them, and each person's own under the bell. */
@Module({
  imports: [BullModule.registerQueue({ name: RULES_QUEUE }), TicketsModule, SubtasksModule, ProblemsModule, ChangesModule, AssetsModule, CrmModule, UsersModule],
  controllers: [RulesController, InboxController],
  providers: [RulesService, RuleRecords, RuleRunner, RuleActor, InboxService, RulesPolicy, RuleJobs, RuleJobScheduler],
  exports: [RuleRunner, RuleRecords],
})
export class NotificationRulesModule {}
