import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { ConnectionsPolicy } from './connections.policy.js';
import { addConnectionSchema, createKeySchema, refreshSchema, restoreSchema, retrieveSchema, type AddConnectionDto, type CreateKeyDto, type RefreshDto, type RestoreDto } from './connections.schemas.js';
import { ConnectionsService } from './connections.service.js';
import { PullKeysService } from './pull-keys.service.js';

const uuid = { schema: z.uuid() };

/** Keys that let another FlowDesk pull from this workspace. */
@Controller('pull-keys')
export class PullKeysController {
  constructor(private readonly keys: PullKeysService) {}

  @Get()
  @Can(ConnectionsPolicy, 'manage')
  list() {
    return this.keys.list();
  }

  @Post()
  @Can(ConnectionsPolicy, 'manage')
  create(@CurrentUser('id') actorId: string, @Body({ schema: createKeySchema }) body: CreateKeyDto) {
    return this.keys.create(actorId, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @Can(ConnectionsPolicy, 'manage')
  remove(@CurrentUser('id') actorId: string, @Param('id', uuid) id: string) {
    return this.keys.remove(actorId, id);
  }
}

/** Other FlowDesks this workspace pulls config sets or clones from. */
@Controller('connections')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Get()
  @Can(ConnectionsPolicy, 'manage')
  list() {
    return this.connections.list();
  }

  @Post()
  @Can(ConnectionsPolicy, 'manage')
  add(@CurrentUser('id') actorId: string, @Body({ schema: addConnectionSchema }) body: AddConnectionDto) {
    return this.connections.add(actorId, body);
  }

  @Get(':id')
  @Can(ConnectionsPolicy, 'manage')
  get(@Param('id', uuid) id: string) {
    return this.connections.get(id);
  }

  @Delete(':id')
  @HttpCode(204)
  @Can(ConnectionsPolicy, 'manage')
  remove(@CurrentUser('id') actorId: string, @Param('id', uuid) id: string) {
    return this.connections.remove(actorId, id);
  }

  @Get(':id/config-sets')
  @Can(ConnectionsPolicy, 'manage')
  configSets(@Param('id', uuid) id: string) {
    return this.connections.configSets(id);
  }

  @Post(':id/config-sets/:setId/retrieve')
  @Can(ConnectionsPolicy, 'manage')
  retrieve(@CurrentUser('id') actorId: string, @Param('id', uuid) id: string, @Param('setId', uuid) setId: string, @Body({ schema: retrieveSchema }) body: { trust: boolean }) {
    return this.connections.retrieve(actorId, id, setId, body.trust);
  }

  /** A new workspace here, from the other one as it is now. */
  @Post(':id/restore')
  @Can(ConnectionsPolicy, 'manage')
  restore(@CurrentUser('id') actorId: string, @Param('id', uuid) id: string, @Body({ schema: restoreSchema }) body: RestoreDto) {
    return this.connections.restore(actorId, id, body);
  }

  /** This workspace replaced by the other one, after a backup. */
  @Post(':id/refresh')
  @Can(ConnectionsPolicy, 'manage')
  refresh(@CurrentUser('id') actorId: string, @Param('id', uuid) id: string, @Body({ schema: refreshSchema }) body: RefreshDto) {
    return this.connections.refresh(actorId, id, body);
  }
}
