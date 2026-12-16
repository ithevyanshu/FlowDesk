import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller.js';
import { ReportsPolicy } from './reports.policy.js';
import { ReportsService } from './reports.service.js';

@Module({
  controllers: [ReportsController],
  providers: [ReportsService, ReportsPolicy],
})
export class ReportsModule {}
