import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';
import { ContactsController } from './contacts.controller.js';
import { ContactsService } from './contacts.service.js';
import { CompanyPolicy, ContactPolicy, DealPolicy } from './crm.policies.js';
import { CustomersModule } from './customers.module.js';
import { DealStagesService } from './deal-stages.service.js';
import { DealsController, DealStagesController } from './deals.controller.js';
import { DealsService } from './deals.service.js';

@Module({
  imports: [CustomersModule],
  controllers: [CompaniesController, ContactsController, DealsController, DealStagesController],
  providers: [CompaniesService, ContactsService, DealsService, DealStagesService, CompanyPolicy, ContactPolicy, DealPolicy],
  exports: [CompaniesService, ContactsService, DealsService],
})
export class CrmModule {}
