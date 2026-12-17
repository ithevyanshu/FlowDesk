import {
  BadRequestException,
  Body,
  Controller,
  Get,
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

/** Cloning a workspace: download it as a file, or make a new workspace from one. */
@Controller('clones')
export class CloneController {
  constructor(private readonly clones: CloneService) {}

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
}
