import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can, Policy } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { hasRole, type User } from '../users/user.js';
import { restMethodSchema, restRequestSchema, sendSchema, type RestMethodDto, type RestRequestDto, type SendDto } from './rest-requests.schemas.js';
import { RestRequestsService } from './rest-requests.service.js';

const idSchema = z.uuid();

@Policy()
export class RestRequestsPolicy {
  /** They act on other systems with those systems' keys: the admins' to set up and to send. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}

/** Calls to other systems' APIs. */
@Controller('rest-requests')
@Can(RestRequestsPolicy, 'manage')
export class RestRequestsController {
  constructor(private readonly requests: RestRequestsService) {}

  @Get()
  list() {
    return this.requests.list();
  }

  @Get('methods')
  choices() {
    return this.requests.choices();
  }

  @Post()
  create(@CurrentUser('id') actorId: string, @Body({ schema: restRequestSchema }) body: RestRequestDto) {
    return this.requests.create(actorId, body);
  }

  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.requests.get(id);
  }

  @Put(':id')
  replace(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: restRequestSchema }) body: RestRequestDto) {
    return this.requests.update(actorId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string) {
    await this.requests.remove(actorId, id);
  }

  @Post(':id/methods')
  addMethod(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: restMethodSchema }) body: RestMethodDto) {
    return this.requests.addMethod(actorId, id, body);
  }

  @Put(':id/methods/:method')
  replaceMethod(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Param('method', { schema: idSchema }) method: string, @Body({ schema: restMethodSchema }) body: RestMethodDto) {
    return this.requests.updateMethod(actorId, id, method, body);
  }

  @Delete(':id/methods/:method')
  @HttpCode(204)
  async removeMethod(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Param('method', { schema: idSchema }) method: string) {
    await this.requests.removeMethod(actorId, id, method);
  }

  /** Sends it now. The other system's answer comes back whole, whatever it says. */
  @Post(':id/methods/:method/send')
  @HttpCode(200)
  @RateLimit('records')
  send(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Param('method', { schema: idSchema }) method: string, @Body({ schema: sendSchema }) body: SendDto) {
    return this.requests.send(actorId, id, method, body.values);
  }
}
