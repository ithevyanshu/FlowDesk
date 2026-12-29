import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { toCsv } from '../../data-transfer/formats.js';
import type { User } from '../../users/user.js';
import { HrPolicy } from '../hr.policy.js';
import { employeeRefSchema, idSchema } from '../hr.schemas.js';
import { componentSchema, createRunSchema, extraSchema, payReportSchema, rateSchema, salarySchema, type ComponentDto, type ExtraDto, type PAY_REPORTS, type RateDto, type SalaryDto } from './pay.schemas.js';
import { PayrollService } from './payroll.service.js';

type Report = (typeof PAY_REPORTS)[number];
const WHO = [{ key: 'number', label: 'Employee' }, { key: 'name', label: 'Name' }];
const COLUMNS: Record<Exclude<Report, 'register'>, { key: string; label: string }[]> = {
  pf: [{ key: 'uan', label: 'UAN' }, { key: 'gross', label: 'Gross pay' }, { key: 'wage', label: 'PF wage' }, { key: 'employee', label: 'Employee share' }, { key: 'pension', label: 'Pension share' }, { key: 'employer', label: 'Employer share after pension' }, { key: 'unpaidDays', label: 'Unpaid days' }],
  esi: [{ key: 'esiNumber', label: 'ESI number' }, { key: 'days', label: 'Days paid' }, { key: 'wage', label: 'ESI wage' }, { key: 'employee', label: 'Employee share' }, { key: 'employer', label: 'Employer share' }],
  'professional-tax': [{ key: 'rate', label: 'Professional tax' }, { key: 'gross', label: 'Gross pay' }, { key: 'amount', label: 'Amount' }],
  'income-tax': [{ key: 'pan', label: 'PAN' }, { key: 'taxable', label: 'Taxable pay' }, { key: 'tax', label: 'Income tax' }],
  bank: [{ key: 'bankHolder', label: 'Name on the account' }, { key: 'bankName', label: 'Bank' }, { key: 'bankAccount', label: 'Account number' }, { key: 'bankIfsc', label: 'IFSC' }, { key: 'net', label: 'Amount' }],
};
const PART: Record<string, string> = { '+': '', '-': ' (deducted)', '*': ' (employer)' };

/** Pay is never kept by the browser or anything between. */
const Private = () => Header('Cache-Control', 'no-store');

@Controller('hr')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('payroll/components')
  @Can(HrPolicy, 'manage')
  components() {
    return this.payroll.components();
  }

  @Post('payroll/components')
  @Can(HrPolicy, 'manage')
  addComponent(@CurrentUser() user: User, @Body({ schema: componentSchema }) body: ComponentDto) {
    return this.payroll.saveComponent(user, body);
  }

  @Put('payroll/components/:id')
  @Can(HrPolicy, 'manage')
  updateComponent(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: componentSchema }) body: ComponentDto) {
    return this.payroll.saveComponent(user, body, id);
  }

  @Get('payroll/rates')
  @Can(HrPolicy, 'manage')
  rates() {
    return this.payroll.rates();
  }

  @Post('payroll/rates')
  @Can(HrPolicy, 'manage')
  addRate(@CurrentUser() user: User, @Body({ schema: rateSchema }) body: RateDto) {
    return this.payroll.addRate(user, body);
  }

  @Delete('payroll/rates/:id')
  @Can(HrPolicy, 'manage')
  removeRate(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.payroll.removeRate(user, id);
  }

  @Get('employees/:ref/salary')
  @Can(HrPolicy, 'use')
  @Private()
  salary(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string) {
    return this.payroll.salary(user, ref);
  }

  @Put('employees/:ref/salary')
  @Can(HrPolicy, 'manage')
  @Private()
  setSalary(@CurrentUser() user: User, @Param('ref', { schema: employeeRefSchema }) ref: string, @Body({ schema: salarySchema }) body: SalaryDto) {
    return this.payroll.setSalary(user, ref, body);
  }

  @Get('payroll/runs')
  @Can(HrPolicy, 'manage')
  runs() {
    return this.payroll.runs();
  }

  @Post('payroll/runs')
  @Can(HrPolicy, 'manage')
  @Private()
  start(@CurrentUser() user: User, @Body({ schema: createRunSchema }) body: z.infer<typeof createRunSchema>) {
    return this.payroll.start(user, body.month);
  }

  @Get('payroll/runs/:id')
  @Can(HrPolicy, 'manage')
  @Private()
  run(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.payroll.openRun(user, id);
  }

  @Delete('payroll/runs/:id')
  @HttpCode(204)
  @Can(HrPolicy, 'manage')
  discard(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.payroll.discard(user, id);
  }

  @Post('payroll/runs/:id/calculate')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  @Private()
  calculate(@Param('id', { schema: idSchema }) id: string) {
    return this.payroll.recalculate(id);
  }

  @Post('payroll/runs/:id/finish')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  @Private()
  finish(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.payroll.finish(user, id);
  }

  @Post('payroll/runs/:id/extras')
  @Can(HrPolicy, 'manage')
  @Private()
  addExtra(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Body({ schema: extraSchema }) body: ExtraDto) {
    return this.payroll.addExtra(user, id, body);
  }

  @Delete('payroll/runs/:id/extras/:extraId')
  @Can(HrPolicy, 'manage')
  @Private()
  removeExtra(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Param('extraId', { schema: idSchema }) extraId: string) {
    return this.payroll.removeExtra(user, id, extraId);
  }

  @Get('payroll/runs/:id/reports/:kind')
  @Can(HrPolicy, 'manage')
  @Private()
  async report(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string, @Param('kind', { schema: payReportSchema }) kind: Report) {
    const { month, state, rows } = await this.payroll.report(user, id, kind);
    const seen = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const lines = (part: string) => seen.filter((k) => k.startsWith(part)).map((key) => ({ key, label: `${key.slice(1)}${PART[part]}` }));
    const columns = kind === 'register' ? [...WHO, { key: 'days', label: 'Days paid' }, ...lines('+'), { key: 'gross', label: 'Gross pay' }, ...lines('-'), { key: 'net', label: 'Net pay' }, ...lines('*')] : [...WHO, ...COLUMNS[kind]];
    return new StreamableFile(Buffer.from(toCsv(columns, rows)), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${kind}-${month}${state === 'draft' ? '-draft' : ''}.csv"` });
  }

  @Get('payslips/mine')
  @Can(HrPolicy, 'use')
  @Private()
  mine(@CurrentUser() user: User) {
    return this.payroll.mine(user);
  }

  @Get('payslips/:id')
  @Can(HrPolicy, 'use')
  @Private()
  slip(@CurrentUser() user: User, @Param('id', { schema: idSchema }) id: string) {
    return this.payroll.slip(user, id);
  }
}
