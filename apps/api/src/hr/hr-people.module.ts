import { Module } from '@nestjs/common';
import { HrPeopleService } from './hr-people.service.js';

/** Apart from HrModule, for what must ask it before changing accounts: users, the workspace switch and refreshes. */
@Module({ providers: [HrPeopleService], exports: [HrPeopleService] })
export class HrPeopleModule {}
