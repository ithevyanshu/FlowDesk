import { Controller, Get, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ReportsPolicy } from './reports.policy.js';
import { summaryQuerySchema, type SummaryQuery } from './reports.schemas.js';
import { ReportsService } from './reports.service.js';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  /** Desk performance for tickets opened in a period. */
  @Get('summary')
  @Can(ReportsPolicy, 'view')
  summary(@Query({ schema: summaryQuerySchema }) query: SummaryQuery) {
    return this.reportsService.summary(query);
  }
}
