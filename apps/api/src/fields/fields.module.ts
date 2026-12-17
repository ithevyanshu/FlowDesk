import { Global, Module } from '@nestjs/common';
import { FieldsController } from './fields.controller.js';
import { FieldsPolicy } from './fields.policy.js';
import { FieldsService } from './fields.service.js';

/** Global: every table's service checks its records' fields here before saving. */
@Global()
@Module({
  controllers: [FieldsController],
  providers: [FieldsService, FieldsPolicy],
  exports: [FieldsService],
})
export class FieldsModule {}
