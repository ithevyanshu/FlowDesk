import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';
import { ContactsController } from './contacts.controller.js';
import { ContactsService } from './contacts.service.js';
import { CompanyPolicy, ContactPolicy } from './crm.policies.js';

@Module({
  controllers: [CompaniesController, ContactsController],
  providers: [CompaniesService, ContactsService, CompanyPolicy, ContactPolicy],
  exports: [CompaniesService, ContactsService],
})
export class CrmModule {}
