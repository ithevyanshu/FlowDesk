import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { AssetPolicy } from './asset.policy.js';
import {
  assetClassSchema,
  assetLinkSchema,
  assetRecordSchema,
  assetRefSchema,
  createAssetSchema,
  listAssetsSchema,
  relationSchema,
  updateAssetSchema,
  type AssetClassDto,
  type CreateAssetDto,
  type ListAssetsQuery,
  type RelationDto,
  type UpdateAssetDto,
} from './assets.schemas.js';
import { AssetsService } from './assets.service.js';

/** Kinds of asset and their fields: read by the desk, changed by admins (AssetsService checks). */
@Controller('asset-classes')
@Can(AssetPolicy, 'read')
export class AssetClassesController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  list() {
    return this.assets.classes();
  }

  @Post()
  create(@CurrentUser() user: User, @Body({ schema: assetClassSchema }) body: AssetClassDto) {
    return this.assets.saveClass(user, null, body);
  }

  @Put(':id')
  update(@CurrentUser() user: User, @Param('id', { schema: z.uuid() }) id: string, @Body({ schema: assetClassSchema }) body: AssetClassDto) {
    return this.assets.saveClass(user, id, body);
  }
}

/** AssetsService checks writes, and access to each ticket, change or problem an asset is linked to. */
@Controller('assets')
@Can(AssetPolicy, 'read')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createAssetSchema }) body: CreateAssetDto) {
    return this.assets.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listAssetsSchema }) query: ListAssetsQuery) {
    return this.assets.findAll(user, query);
  }

  /** The assets a ticket, change or problem is about, and what depends on them. */
  @Get('linked/:record')
  linked(@CurrentUser() user: User, @Param('record', { schema: assetRecordSchema }) record: string) {
    return this.assets.linkedTo(user, record);
  }

  @Get(':ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string) {
    return this.assets.findOne(user, ref);
  }

  @Patch(':ref')
  update(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string, @Body({ schema: updateAssetSchema }) body: UpdateAssetDto) {
    return this.assets.update(user, ref, body);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string) {
    return this.assets.activity(user, ref);
  }

  @Get(':ref/graph')
  graph(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string) {
    return this.assets.graph(user, ref);
  }

  @Post(':ref/relations')
  @HttpCode(200)
  relate(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string, @Body({ schema: relationSchema }) body: RelationDto) {
    return this.assets.relate(user, ref, body);
  }

  @Post(':ref/relations/remove')
  @HttpCode(200)
  unrelate(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string, @Body({ schema: relationSchema }) body: RelationDto) {
    return this.assets.unrelate(user, ref, body);
  }

  @Post(':ref/links')
  @HttpCode(200)
  link(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string, @Body({ schema: assetLinkSchema }) body: { record: string }) {
    return this.assets.link(user, ref, body.record);
  }

  @Delete(':ref/links/:record')
  unlink(@CurrentUser() user: User, @Param('ref', { schema: assetRefSchema }) ref: string, @Param('record', { schema: assetRecordSchema }) record: string) {
    return this.assets.unlink(user, ref, record);
  }
}
