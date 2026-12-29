import { Module } from '@nestjs/common';
import { EmployeeImportService } from './employee-import.service.js';
import { EmployeesService } from './employees.service.js';
import { HrPeopleModule } from './hr-people.module.js';
import { HrController } from './hr.controller.js';
import { HrPolicy } from './hr.policy.js';

/** Employee records (docs/design/hrms-poa.md). Exports nothing: no other module reads them. */
@Module({
  imports: [HrPeopleModule],
  controllers: [HrController],
  providers: [EmployeesService, EmployeeImportService, HrPolicy],
})
export class HrModule {}
