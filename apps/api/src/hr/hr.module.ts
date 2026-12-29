import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { UsersModule } from '../users/users.module.js';
import { AttendanceController } from './attendance/attendance.controller.js';
import { AttendanceService } from './attendance/attendance.service.js';
import { DocumentsService } from './documents/documents.service.js';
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
import { PayInputsController } from './pay/pay-inputs.controller.js';
import { PayInputsService } from './pay/pay-inputs.service.js';
import { PayrollController } from './pay/payroll.controller.js';
import { PayrollService } from './pay/payroll.service.js';
import { ReviewsController } from './reviews/reviews.controller.js';
import { ReviewsService } from './reviews/reviews.service.js';
import { HiringController } from './hiring/hiring.controller.js';
import { HiringService } from './hiring/hiring.service.js';
import { ChecklistsService } from './people-moves/checklists.service.js';
import { LeaversService } from './people-moves/leavers.service.js';
import { MovesController } from './people-moves/moves.controller.js';

/** Employee records (docs/design/hrms-poa.md). Exports nothing: no other module reads them. */
@Module({
  imports: [HrPeopleModule, UsersModule, TicketsModule, SubtasksModule, BullModule.registerQueue({ name: HR_QUEUE })],
  controllers: [LeaveController, MovesController, AttendanceController, PayInputsController, PayrollController, ReviewsController, HiringController, HrSettingsController, HrController, LeaveLinksController],
  providers: [EmployeesService, EmployeeImportService, HrPolicy, HrSettingsService, LeaveService, LeaveLinksService, ChecklistsService, DocumentsService, LeaversService, AttendanceService, PayInputsService, PayrollService, ReviewsService, HiringService, HrMails, HrDaily, HrJobs, HrJobScheduler],
})
export class HrModule {}
