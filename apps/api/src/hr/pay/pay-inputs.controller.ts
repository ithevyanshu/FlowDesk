import { Body, Controller, Get, Header, Post, Query, StreamableFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FilesInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { toCsv } from '../../data-transfer/formats.js';
import type { User } from '../../users/user.js';
import type { UploadedFile } from '../documents/documents.service.js';
import { HrPolicy } from '../hr.policy.js';
import { PayInputsService } from './pay-inputs.service.js';

const month = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'Write the month as 2026-12');
const querySchema = z.object({ month: month.optional() });
const fileSchema = querySchema.extend({ private: z.enum(['yes', 'no']).default('no') });
const monthSchema = z.object({ month });

const COLUMNS = [
  { key: 'number', label: 'Employee' },
  { key: 'name', label: 'Name' },
  { key: 'jobTitle', label: 'Job title' },
  { key: 'department', label: 'Department' },
  { key: 'type', label: 'Employment' },
  { key: 'joinedOn', label: 'Joined' },
  { key: 'lastWorkingDay', label: 'Last working day' },
  { key: 'joiner', label: 'Joined this month' },
  { key: 'leaver', label: 'Left this month' },
  { key: 'daysEmployed', label: 'Days employed' },
  { key: 'unpaidLeave', label: 'Unpaid leave' },
  { key: 'absent', label: 'Absent' },
  { key: 'daysToPay', label: 'Days to pay' },
  { key: 'changes', label: 'Changed this month' },
];
const PRIVATE = [
  { key: 'pan', label: 'PAN' },
  { key: 'uan', label: 'UAN' },
  { key: 'bankHolder', label: 'Name on the account' },
  { key: 'bankName', label: 'Bank' },
  { key: 'bankAccount', label: 'Account number' },
  { key: 'bankIfsc', label: 'IFSC' },
];

@Controller('hr')
export class PayInputsController {
  constructor(private readonly inputs: PayInputsService) {}

  @Get('payroll/inputs')
  @Can(HrPolicy, 'manage')
  month(@Query({ schema: querySchema }) query: z.infer<typeof querySchema>) {
    return this.inputs.month(query.month);
  }

  @Get('payroll/inputs/file')
  @Can(HrPolicy, 'manage')
  @Header('Cache-Control', 'no-store')
  async file(@CurrentUser() user: User, @Query({ schema: fileSchema }) query: z.infer<typeof fileSchema>) {
    const { month: of, rows } = await this.inputs.file(user, query.month, query.private === 'yes');
    return new StreamableFile(Buffer.from(toCsv(query.private === 'yes' ? [...COLUMNS, ...PRIVATE] : COLUMNS, rows)), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="payroll-${of}.csv"` });
  }

  @Get('payslips')
  @Can(HrPolicy, 'manage')
  payslips(@Query({ schema: monthSchema }) query: z.infer<typeof monthSchema>) {
    return this.inputs.payslips(query.month);
  }

  @Post('payslips')
  @Can(HrPolicy, 'manage')
  @UseInterceptors(FilesInterceptor('files', 50, { limits: { fileSize: 1024 * 1024, files: 50 } }))
  add(@CurrentUser() user: User, @Body({ schema: monthSchema }) body: z.infer<typeof monthSchema>, @UploadedFiles() files: UploadedFile[] | undefined) {
    return this.inputs.addPayslips(user, body.month, files ?? []);
  }
}
