import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { password } from '../auth/auth.schemas.js';
import type { User } from '../users/user.js';
import { CLONE_MODES, MAX_CLONE_BYTES } from './clone-file.js';
import { ClonePolicy } from './clone.policy.js';
import { CloneService } from './clone.service.js';
import { CloneRefreshService } from './refresh.service.js';

const exportSchema = z
  .object({
    mode: z.enum(CLONE_MODES),
    maskText: z.enum(['true', 'false']).default('false'),
  })
  .strict();

// Multipart fields arrive as text.
const restoreSchema = z
  .object({
    name: z.string().trim().min(2, 'Name the new workspace').max(200),
    trust: z.enum(['true', 'false']).default('false'),
    adminName: z.string().trim().max(200).optional(),
    adminEmail: z.email().optional(),
    adminPassword: password.optional(),
  })
  .strict();

const yes = z.enum(['true', 'false']).default('true');
const refreshSchema = z
  .object({
    confirm: z.string().max(200),
    trust: z.enum(['true', 'false']).default('false'),
    keepAdmins: yes,
    keepAgentKeys: yes,
    keepBranding: yes,
  })
  .strict();
const undoSchema = z.object({ confirm: z.string().max(200) }).strict();

/** Cloning a workspace: download it as a file, or make a new workspace from one. */
@Controller('clones')
export class CloneController {
  constructor(
    private readonly clones: CloneService,
    private readonly refreshes: CloneRefreshService,
  ) {}

  @Get('status')
  @Can(ClonePolicy, 'manage')
  status() {
    return this.clones.status();
  }

  /** GET /api/clones/export?mode=test&maskText=true: this workspace as a .flowdesk-clone file. */
  @Get('export')
  @Can(ClonePolicy, 'manage')
  async export(
    @CurrentUser() user: User,
    @Query() query: Record<string, unknown>,
  ) {
    const parsed = exportSchema.safeParse(query);
    if (!parsed.success)
      throw new BadRequestException('mode: use move or test');
    const { filename, bytes, manifest } = await this.clones.export(
      user.id,
      user.orgId,
      { mode: parsed.data.mode, maskText: parsed.data.maskText === 'true' },
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Clone-Rows': String(
          Object.values(manifest.counts).reduce((a, b) => a + b, 0),
        ),
      },
    });
  }

  /** POST /api/clones/restore (multipart: file, name, trust, admin*): a new workspace from a clone file. */
  @Post('restore')
  @Can(ClonePolicy, 'manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CLONE_BYTES, files: 1 },
    }),
  )
  restore(
    @CurrentUser() user: User,
    @UploadedFile() file: { buffer?: Buffer } | undefined,
    @Body({ schema: restoreSchema }) body: z.infer<typeof restoreSchema>,
  ) {
    if (!file?.buffer)
      throw new BadRequestException('Choose a .flowdesk-clone file');
    const admin =
      body.adminEmail && body.adminPassword
        ? {
            name: body.adminName || body.adminEmail,
            email: body.adminEmail,
            password: body.adminPassword,
          }
        : undefined;
    return this.clones.restore(user.id, file.buffer, {
      name: body.name,
      trust: body.trust === 'true',
      admin,
    });
  }

  /** POST /api/clones/refresh (multipart: file, confirm, trust, keep*): this workspace replaced by a clone, after a backup. */
  @Post('refresh')
  @Can(ClonePolicy, 'manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_CLONE_BYTES, files: 1 },
    }),
  )
  refresh(
    @CurrentUser() user: User,
    @UploadedFile() file: { buffer?: Buffer } | undefined,
    @Body({ schema: refreshSchema }) body: z.infer<typeof refreshSchema>,
  ) {
    if (!file?.buffer)
      throw new BadRequestException('Choose a .flowdesk-clone file');
    return this.refreshes.refresh(user.id, user.orgId, file.buffer, {
      confirm: body.confirm,
      trust: body.trust === 'true',
      keepAdmins: body.keepAdmins === 'true',
      keepAgentKeys: body.keepAgentKeys === 'true',
      keepBranding: body.keepBranding === 'true',
    });
  }

  /** The backups taken before this workspace's refreshes, for 7 days. */
  @Get('backups')
  @Can(ClonePolicy, 'manage')
  backups(@CurrentUser() user: User) {
    return this.refreshes.backups(user.orgId);
  }

  /** POST /api/clones/backups/:id/undo { confirm }: the workspace back as it was before its latest refresh. */
  @Post('backups/:id/undo')
  @Can(ClonePolicy, 'manage')
  undo(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: undoSchema }) body: z.infer<typeof undoSchema>,
  ) {
    return this.refreshes.undo(user.id, user.orgId, id, body.confirm);
  }
}
