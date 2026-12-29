import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import { MAX_ATTACHMENT_SIZE } from '../../tickets/attachment-rules.js';
import type { User } from '../../users/user.js';
import { updateDocumentSchema, type UpdateDocumentDto } from '../documents/documents.schemas.js';
import { DocumentsService, type UploadedFile as HrFile } from '../documents/documents.service.js';
import { HrPolicy } from '../hr.policy.js';
import { employeeRefSchema, idSchema } from '../hr.schemas.js';
import { deleteEmployeeSchema, moveReportsSchema, starterSchema, startChecklistSchema, taskDoneSchema, templateSchema, type StartChecklistDto, type TemplateDto } from './checklists.schemas.js';
import { ChecklistsService } from './checklists.service.js';
import { LeaversService } from './leavers.service.js';

const ref = { schema: employeeRefSchema };
const id = { schema: idSchema };

/** Joining, leaving, documents and deletion. The services decide what `use` means for each person. */
@Controller('hr')
export class MovesController {
  constructor(
    private readonly checklists: ChecklistsService,
    private readonly documents: DocumentsService,
    private readonly leavers: LeaversService,
  ) {}

  @Get('checklists')
  @Can(HrPolicy, 'manage')
  templates() {
    return this.checklists.templates();
  }

  @Post('checklists')
  @Can(HrPolicy, 'manage')
  addTemplate(@CurrentUser() user: User, @Body({ schema: templateSchema }) body: TemplateDto) {
    return this.checklists.saveTemplate(user, body);
  }

  @Post('checklists/starter')
  @Can(HrPolicy, 'manage')
  starter(@CurrentUser() user: User, @Body({ schema: starterSchema }) body: z.infer<typeof starterSchema>) {
    return this.checklists.addStarter(user, body.groupId);
  }

  @Put('checklists/:id')
  @Can(HrPolicy, 'manage')
  changeTemplate(@CurrentUser() user: User, @Param('id', id) template: string, @Body({ schema: templateSchema }) body: TemplateDto) {
    return this.checklists.saveTemplate(user, body, template);
  }

  @Delete('checklists/:id')
  @Can(HrPolicy, 'manage')
  removeTemplate(@CurrentUser() user: User, @Param('id', id) template: string) {
    return this.checklists.removeTemplate(user, template);
  }

  @Get('groups')
  @Can(HrPolicy, 'manage')
  groups() {
    return this.checklists.groups();
  }

  @Get('tasks')
  @Can(HrPolicy, 'use')
  tasks(@CurrentUser() user: User) {
    return this.checklists.mine(user);
  }

  @Patch('tasks/:id')
  @Can(HrPolicy, 'use')
  finish(@CurrentUser() user: User, @Param('id', id) task: string, @Body({ schema: taskDoneSchema }) body: z.infer<typeof taskDoneSchema>) {
    return this.checklists.finish(user, task, body.done);
  }

  @Get('employees/:ref/checklists')
  @Can(HrPolicy, 'use')
  ofEmployee(@CurrentUser() user: User, @Param('ref', ref) employee: string) {
    return this.checklists.ofEmployee(user, employee);
  }

  @Post('employees/:ref/checklists')
  @Can(HrPolicy, 'manage')
  start(@CurrentUser() user: User, @Param('ref', ref) employee: string, @Body({ schema: startChecklistSchema }) body: StartChecklistDto) {
    return this.checklists.start(user, employee, body);
  }

  @Get('employees/:ref/handover')
  @Can(HrPolicy, 'use')
  handover(@CurrentUser() user: User, @Param('ref', ref) employee: string) {
    return this.checklists.handover(user, employee);
  }

  @Post('employees/:ref/reports')
  @HttpCode(200)
  @Can(HrPolicy, 'manage')
  moveReports(@CurrentUser() user: User, @Param('ref', ref) employee: string, @Body({ schema: moveReportsSchema }) body: z.infer<typeof moveReportsSchema>) {
    return this.checklists.moveReports(user, employee, body.manager);
  }

  // ---------------------------------------------------------------- documents

  @Get('employees/:ref/documents')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: User, @Param('ref', ref) employee: string) {
    return this.documents.list(user, employee);
  }

  /** Held in memory, so nothing unencrypted touches the disk. */
  @Post('employees/:ref/documents')
  @Can(HrPolicy, 'use')
  @RateLimit('records')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_SIZE, files: 1 } }))
  add(@CurrentUser() user: User, @Param('ref', ref) employee: string, @Body() body: unknown, @UploadedFile() file: HrFile | undefined) {
    return this.documents.add(user, employee, body, file);
  }

  @Get('documents/:id/file')
  @Can(HrPolicy, 'use')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async file(@CurrentUser() user: User, @Param('id', id) document: string) {
    const { bytes, fileName, mimeType } = await this.documents.file(user, document);
    return new StreamableFile(bytes, { type: mimeType, length: bytes.length, disposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` });
  }

  @Patch('documents/:id')
  @Can(HrPolicy, 'manage')
  changeDocument(@CurrentUser() user: User, @Param('id', id) document: string, @Body({ schema: updateDocumentSchema }) body: UpdateDocumentDto) {
    return this.documents.update(user, document, body);
  }

  @Delete('documents/:id')
  @Can(HrPolicy, 'manage')
  removeDocument(@CurrentUser() user: User, @Param('id', id) document: string) {
    return this.documents.remove(user, document);
  }

  // ---------------------------------------------------------------- deletion

  @Get('retention')
  @Can(HrPolicy, 'manage')
  due() {
    return this.leavers.dueForDeletion();
  }

  @Delete('employees/:ref')
  @HttpCode(204)
  @Can(HrPolicy, 'manage')
  async deleteEmployee(@CurrentUser() user: User, @Param('ref', ref) employee: string, @Body({ schema: deleteEmployeeSchema }) body: z.infer<typeof deleteEmployeeSchema>) {
    await this.leavers.delete(user, employee, body.number);
  }
}
