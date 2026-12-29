import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { EmployeeImportService } from './employee-import.service.js';
import { EmployeesService } from './employees.service.js';
import { HrMails } from './hr-mails.js';
import { HrPeopleModule } from './hr-people.module.js';
import { HrSettingsController } from './hr-settings.controller.js';
import { HrSettingsService } from './hr-settings.service.js';
import { HrController } from './hr.controller.js';
import { HR_QUEUE, HrDaily, HrJobs, HrJobScheduler } from './hr.jobs.js';
import { HrPolicy } from './hr.policy.js';
import { LeaveLinksController, LeaveLinksService } from './leave/leave-links.js';
import { LeaveController } from './leave/leave.controller.js';
import { LeaveService } from './leave/leave.service.js';

/** Employee records (docs/design/hrms-poa.md). Exports nothing: no other module reads them. */
@Module({
  imports: [HrPeopleModule, UsersModule, BullModule.registerQueue({ name: HR_QUEUE })],
  controllers: [LeaveController, HrSettingsController, HrController, LeaveLinksController],
  providers: [EmployeesService, EmployeeImportService, HrPolicy, HrSettingsService, LeaveService, LeaveLinksService, HrMails, HrDaily, HrJobs, HrJobScheduler],
})
export class HrModule {}
