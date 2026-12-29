import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ActivitiesController } from './activities.controller.js';
import { ACTIVITIES_QUEUE, ActivityReminders, ActivityReminderScheduler } from './activities.jobs.js';
import { ActivitiesService } from './activities.service.js';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';
import { ContactsController } from './contacts.controller.js';
import { ContactsService } from './contacts.service.js';
import { ActivityPolicy, CompanyPolicy, ContactPolicy, CrmPortalPolicy, DealPolicy } from './crm.policies.js';
import { CrmPortalController } from './crm-portal.controller.js';
import { CrmPortalService } from './crm-portal.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { PortalAccessService } from './portal-access.service.js';
import { CustomersModule } from './customers.module.js';
import { DealStagesService } from './deal-stages.service.js';
import { DealsController, DealStagesController } from './deals.controller.js';
import { DealsService } from './deals.service.js';

@Module({
  imports: [AuthModule, CustomersModule, BullModule.registerQueue({ name: ACTIVITIES_QUEUE })],
  controllers: [CompaniesController, ContactsController, DealsController, DealStagesController, ActivitiesController, CrmPortalController],
  providers: [CompaniesService, ContactsService, PortalAccessService, DealsService, DealStagesService, ActivitiesService, ActivityReminders, ActivityReminderScheduler, CompanyPolicy, ContactPolicy, DealPolicy, ActivityPolicy, CrmPortalPolicy, CrmPortalService],
  exports: [CompaniesService, ContactsService, DealsService],
})
export class CrmModule {}
