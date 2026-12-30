import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { SalesDocumentKind } from '../database/schema.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { BillingSettingsService } from './billing-settings.service.js';
import {
  billingSettingsSchema,
  cancelSchema,
  createDocumentSchema,
  documentRefSchema,
  listDocumentsSchema,
  paymentSchema,
  quoteStatusSchema,
  sendSchema,
  updateDocumentSchema,
  type BillingSettingsDto,
  type CreateDocumentDto,
  type ListDocumentsQuery,
  type PaymentDto,
  type SendDto,
  type UpdateDocumentDto,
} from './billing.schemas.js';
import { SalesDocumentsService } from './sales-documents.service.js';

const kindSchema = z.enum(['quotes', 'invoices']).transform((v): SalesDocumentKind => (v === 'quotes' ? 'quote' : 'invoice'));
const ref = { schema: documentRefSchema };
const kind = { schema: kindSchema };

/** The service checks who may see and change which ones. Customers are kept out like everywhere else. */
@Controller('billing')
@Can.Anyone()
export class BillingController {
  constructor(
    private readonly documents: SalesDocumentsService,
    private readonly settings: BillingSettingsService,
  ) {}

  @Get('settings')
  showSettings(@CurrentUser() user: User) {
    return this.settings.show(user);
  }

  @Patch('settings')
  updateSettings(@CurrentUser() user: User, @Body({ schema: billingSettingsSchema }) body: BillingSettingsDto) {
    return this.settings.update(user, body);
  }

  @Post('quotes/:ref/status')
  @HttpCode(200)
  status(@CurrentUser() user: User, @Param('ref', ref) id: string, @Body({ schema: quoteStatusSchema }) body: z.infer<typeof quoteStatusSchema>) {
    return this.documents.setStatus(user, id, body.status);
  }

  @Post('quotes/:ref/invoice')
  @RateLimit('records')
  invoice(@CurrentUser() user: User, @Param('ref', ref) id: string) {
    return this.documents.invoiceFrom(user, id);
  }

  @Post('invoices/:ref/issue')
  @HttpCode(200)
  issue(@CurrentUser() user: User, @Param('ref', ref) id: string) {
    return this.documents.issue(user, id);
  }

  @Post('invoices/:ref/payments')
  addPayment(@CurrentUser() user: User, @Param('ref', ref) id: string, @Body({ schema: paymentSchema }) body: PaymentDto) {
    return this.documents.addPayment(user, id, body);
  }

  @Delete('invoices/:ref/payments/:payment')
  removePayment(@CurrentUser() user: User, @Param('ref', ref) id: string, @Param('payment', { schema: z.uuid() }) payment: string) {
    return this.documents.removePayment(user, id, payment);
  }

  @Get(':kind')
  findAll(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Query({ schema: listDocumentsSchema }) query: ListDocumentsQuery) {
    return this.documents.findAll(user, k, query);
  }

  @Post(':kind')
  @RateLimit('records')
  create(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Body({ schema: createDocumentSchema }) body: CreateDocumentDto) {
    return this.documents.create(user, k, body);
  }

  @Get(':kind/:ref')
  findOne(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Param('ref', ref) id: string) {
    return this.documents.findOne(user, k, id);
  }

  @Get(':kind/:ref/activity')
  activity(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Param('ref', ref) id: string) {
    return this.documents.activity(user, k, id);
  }

  @Patch(':kind/:ref')
  update(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Param('ref', ref) id: string, @Body({ schema: updateDocumentSchema }) body: UpdateDocumentDto) {
    return this.documents.update(user, k, id, body);
  }

  @Post(':kind/:ref/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Param('ref', ref) id: string, @Body({ schema: cancelSchema }) body: z.infer<typeof cancelSchema>) {
    return this.documents.cancel(user, k, id, body.reason);
  }

  @Post(':kind/:ref/send')
  @HttpCode(200)
  @RateLimit('records')
  send(@CurrentUser() user: User, @Param('kind', kind) k: SalesDocumentKind, @Param('ref', ref) id: string, @Body({ schema: sendSchema }) body: SendDto) {
    return this.documents.send(user, k, id, body);
  }
}
