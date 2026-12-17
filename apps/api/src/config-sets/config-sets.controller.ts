import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { ConfigSetsPolicy } from './config-sets.policy.js';
import { ConfigSetsService } from './config-sets.service.js';
import { MAX_FILE_CHARS } from './file.js';

const id = z.uuid();
const name = z.string().trim().min(2, 'Give the set a name').max(200);
const createSchema = z
  .object({ name, description: z.string().trim().max(2000).optional() })
  .strict();
const updateSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(2000).optional(),
    state: z.enum(['in_progress', 'complete', 'ignore']).optional(),
  })
  .strict();
const currentSchema = z.object({ setId: z.uuid().nullable() }).strict();
const moveSchema = z
  .object({ entryIds: z.array(z.uuid()).min(1).max(5000), to: z.uuid() })
  .strict();
const retrieveSchema = z
  .object({
    content: z.string().min(1).max(MAX_FILE_CHARS),
    trust: z.boolean().default(false),
  })
  .strict();
const choiceSchema = z
  .object({ choice: z.enum(['take', 'skip']).nullable() })
  .strict();

/** Config sets: record setup changes, export them, and retrieve, preview, commit and back out sets from other instances. */
@Controller('config-sets')
export class ConfigSetsController {
  constructor(private readonly sets: ConfigSetsService) {}

  @Get()
  @Can(ConfigSetsPolicy, 'manage')
  list(@CurrentUser('id') actorId: string) {
    return this.sets.list(actorId);
  }

  @Post()
  @Can(ConfigSetsPolicy, 'manage')
  create(
    @CurrentUser('id') actorId: string,
    @Body({ schema: createSchema }) body: z.infer<typeof createSchema>,
  ) {
    return this.sets.create(actorId, body);
  }

  /** The set your setup changes go to now. */
  @Get('current')
  @Can(ConfigSetsPolicy, 'manage')
  current(@CurrentUser('id') actorId: string) {
    return this.sets.current(actorId);
  }

  @Put('current')
  @Can(ConfigSetsPolicy, 'manage')
  makeCurrent(
    @CurrentUser('id') actorId: string,
    @Body({ schema: currentSchema }) body: z.infer<typeof currentSchema>,
  ) {
    return this.sets.makeCurrent(actorId, body.setId);
  }

  /** POST /api/config-sets/retrieve {content, trust}: brings in a file from another instance, without applying it. */
  @Post('retrieve')
  @Can(ConfigSetsPolicy, 'manage')
  retrieve(
    @CurrentUser('id') actorId: string,
    @Body({ schema: retrieveSchema }) body: z.infer<typeof retrieveSchema>,
  ) {
    return this.sets.retrieve(actorId, body.content, body.trust);
  }

  @Get(':id')
  @Can(ConfigSetsPolicy, 'manage')
  get(@Param('id', { schema: id }) setId: string) {
    return this.sets.get(setId);
  }

  @Patch(':id')
  @Can(ConfigSetsPolicy, 'manage')
  update(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: id }) setId: string,
    @Body({ schema: updateSchema }) body: z.infer<typeof updateSchema>,
  ) {
    return this.sets.update(actorId, setId, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @Can(ConfigSetsPolicy, 'manage')
  remove(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: id }) setId: string,
  ) {
    return this.sets.remove(actorId, setId);
  }

  @Delete(':id/entries/:entryId')
  @HttpCode(204)
  @Can(ConfigSetsPolicy, 'manage')
  removeEntry(
    @Param('id', { schema: id }) setId: string,
    @Param('entryId', { schema: id }) entryId: string,
  ) {
    return this.sets.removeEntry(setId, entryId);
  }

  @Post(':id/move')
  @HttpCode(204)
  @Can(ConfigSetsPolicy, 'manage')
  move(
    @Param('id', { schema: id }) setId: string,
    @Body({ schema: moveSchema }) body: z.infer<typeof moveSchema>,
  ) {
    return this.sets.move(setId, body.entryIds, body.to);
  }

  /** The set as a signed JSON file to retrieve on another instance. */
  @Get(':id/export')
  @Can(ConfigSetsPolicy, 'manage')
  async export(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: id }) setId: string,
  ) {
    const { filename, file } = await this.sets.export(actorId, setId);
    return new Response(JSON.stringify(file, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  @Get(':id/preview')
  @Can(ConfigSetsPolicy, 'manage')
  preview(@Param('id', { schema: id }) setId: string) {
    return this.sets.preview(setId);
  }

  @Put(':id/entries/:entryId/choice')
  @HttpCode(204)
  @Can(ConfigSetsPolicy, 'manage')
  choose(
    @Param('id', { schema: id }) setId: string,
    @Param('entryId', { schema: id }) entryId: string,
    @Body({ schema: choiceSchema }) body: z.infer<typeof choiceSchema>,
  ) {
    return this.sets.choose(setId, entryId, body.choice);
  }

  @Post(':id/commit')
  @HttpCode(200)
  @Can(ConfigSetsPolicy, 'manage')
  commit(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: id }) setId: string,
  ) {
    return this.sets.commit(actorId, setId);
  }

  @Post(':id/back-out')
  @HttpCode(204)
  @Can(ConfigSetsPolicy, 'manage')
  backOut(
    @CurrentUser('id') actorId: string,
    @Param('id', { schema: id }) setId: string,
  ) {
    return this.sets.backOut(actorId, setId);
  }
}
