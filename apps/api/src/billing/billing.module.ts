import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module.js';
import { CustomersModule } from '../crm/customers.module.js';
import { BillingController } from './billing.controller.js';
import { BillingSettingsService } from './billing-settings.service.js';
import { SalesDocumentMail } from './sales-document.mail.js';
import { SalesDocumentsService } from './sales-documents.service.js';

/** Quotes and invoices. */
@Module({
  imports: [CrmModule, CustomersModule],
  controllers: [BillingController],
  providers: [SalesDocumentsService, BillingSettingsService, SalesDocumentMail],
  exports: [SalesDocumentsService],
})
export class BillingModule {}
