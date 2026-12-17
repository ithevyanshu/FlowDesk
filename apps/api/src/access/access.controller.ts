import { Body, Controller, Get, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { AccessPolicy } from './access.policy.js';
import { updateAccessSchema, type UpdateAccessDto } from './access.schemas.js';
import { AccessService } from './access.service.js';

@Controller('access')
export class AccessController {
  constructor(private readonly accessService: AccessService) {}

  @Get()
  @Can(AccessPolicy, 'manage')
  get() {
    return this.accessService.all();
  }

  @Put()
  @Can(AccessPolicy, 'manage')
  save(@CurrentUser('id') actorId: string, @Body({ schema: updateAccessSchema }) body: UpdateAccessDto) {
    return this.accessService.save(actorId, body.rules);
  }
}
