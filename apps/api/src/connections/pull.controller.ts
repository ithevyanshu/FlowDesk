import { Controller, Get, Header, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { z } from 'zod';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import { PullKeysService } from './pull-keys.service.js';

/** What another FlowDesk pulls. Nobody signs in: the key says which workspace, and what of it. */
@Public()
@Controller('pull')
export class PullController {
  constructor(private readonly keys: PullKeysService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RateLimit('links')
  info(@Headers('authorization') key: string | undefined) {
    return this.keys.info(key);
  }

  @Get('config-sets')
  @Header('Cache-Control', 'no-store')
  @RateLimit('links')
  sets(@Headers('authorization') key: string | undefined) {
    return this.keys.configSets(key);
  }

  @Get('config-sets/:id')
  @Header('Cache-Control', 'no-store')
  @RateLimit('links')
  set(@Headers('authorization') key: string | undefined, @Param('id', { schema: z.uuid() }) id: string) {
    return this.keys.configSet(key, id);
  }

  /** The whole workspace, as the key allows it: a masked test copy, or an encrypted move. */
  @Post('clone')
  @HttpCode(200)
  @RateLimit('links')
  async clone(@Headers('authorization') key: string | undefined) {
    const bytes = await this.keys.clone(key);
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  }
}
