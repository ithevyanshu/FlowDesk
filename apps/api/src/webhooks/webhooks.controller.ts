import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can, Policy } from '@nestjs/authorization';
import { z } from 'zod';
import { hasRole, type User } from '../users/user.js';
import { webhookSchema, webhookSwitchSchema, type WebhookDto } from './webhooks.schemas.js';
import { WebhooksService } from './webhooks.service.js';

const idSchema = z.uuid();
const deliverySchema = z.coerce.number().int().positive();

@Policy()
export class WebhooksPolicy {
  /** A webhook sends the workspace's records elsewhere: the admins' to decide. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}

/** Telling other systems when records change. */
@Controller('webhooks')
@Can(WebhooksPolicy, 'manage')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  list() {
    return this.webhooks.list();
  }

  @Post()
  create(@CurrentUser('id') actorId: string, @Body({ schema: webhookSchema }) body: WebhookDto) {
    return this.webhooks.create(actorId, body);
  }

  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.webhooks.get(id);
  }

  @Put(':id')
  replace(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: webhookSchema }) body: WebhookDto) {
    return this.webhooks.update(actorId, id, body);
  }

  @Patch(':id')
  switch(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string, @Body({ schema: webhookSwitchSchema }) body: { active: boolean }) {
    return this.webhooks.update(actorId, id, body);
  }

  @Post(':id/test')
  @HttpCode(200)
  test(@Param('id', { schema: idSchema }) id: string) {
    return this.webhooks.test(id);
  }

  @Post(':id/secret')
  @HttpCode(200)
  secret(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string) {
    return this.webhooks.renewSecret(actorId, id);
  }

  @Post(':id/deliveries/:delivery/again')
  @HttpCode(200)
  again(@Param('id', { schema: idSchema }) id: string, @Param('delivery', { schema: deliverySchema }) delivery: number) {
    return this.webhooks.again(id, delivery);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser('id') actorId: string, @Param('id', { schema: idSchema }) id: string) {
    await this.webhooks.remove(actorId, id);
  }
}
