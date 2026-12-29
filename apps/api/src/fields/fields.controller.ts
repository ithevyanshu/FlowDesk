import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { CustomTable } from './field-catalog.js';
import { FieldsPolicy } from './fields.policy.js';
import { fieldKeySchema, fieldSchema, newFieldSchema, tableSchema, type FieldDto, type NewFieldDto } from './fields.schemas.js';
import { FieldsService } from './fields.service.js';

/**
 * Tables and their fields. Everyone signed in reads them (every form needs to know what to
 * show and ask for); only admins change them.
 */
@Controller('tables')
export class FieldsController {
  constructor(
    private readonly fields: FieldsService,
    private readonly access: AccessService,
  ) {}

  /** Every table the workspace uses. */
  @Get()
  @Can.Anyone()
  all() {
    return Object.fromEntries(Object.entries(this.fields.all()).filter(([table]) => this.access.inUse(table as CustomTable)));
  }

  @Get(':table/fields/:key')
  @Can.Anyone()
  get(@Param('table', { schema: tableSchema }) table: CustomTable, @Param('key', { schema: fieldKeySchema }) key: string) {
    return this.fields.get(table, key);
  }

  @Post(':table/fields')
  @Can(FieldsPolicy, 'manage')
  create(@CurrentUser('id') actorId: string, @Param('table', { schema: tableSchema }) table: CustomTable, @Body({ schema: newFieldSchema }) body: NewFieldDto) {
    return this.fields.create(actorId, table, body);
  }

  @Patch(':table/fields/:key')
  @Can(FieldsPolicy, 'manage')
  update(
    @CurrentUser('id') actorId: string,
    @Param('table', { schema: tableSchema }) table: CustomTable,
    @Param('key', { schema: fieldKeySchema }) key: string,
    @Body({ schema: fieldSchema }) body: FieldDto,
  ) {
    return this.fields.update(actorId, table, key, body);
  }
}
