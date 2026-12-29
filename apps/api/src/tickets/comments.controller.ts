import { BadRequestException, Body, Controller, Get, Param, Post, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { OpenToCustomers } from '../access/customer-access.js';
import { FilesInterceptor } from '@nestjs/platform-express';
import { serveFile, StorageDisk, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import type { Request, Response } from 'express';
import type { User } from '../users/user.js';
import { ATTACHMENT_TYPES, detectAttachmentType, MAX_ATTACHMENT_SIZE, MAX_ATTACHMENTS_PER_NOTE } from './attachment-rules.js';
import { attachmentParamsSchema, createCommentSchema } from './comments.schemas.js';
import { CommentsService } from './comments.service.js';
import { ticketRefSchema } from './tickets.schemas.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

/** Every signed-in user may call these; CommentsService checks TicketPolicy per ticket. */
@Controller('tickets/:ref')
@Can.Anyone()
export class CommentsController {
  constructor(
    private readonly commentsService: CommentsService,
    private readonly disk: StorageDisk,
  ) {}

  @Get('comments')
  @OpenToCustomers()
  list(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.commentsService.list(user, ref);
  }

  /**
   * A reply or work note, as JSON or as multipart with up to five `files`.
   * Files are type-checked from their bytes and streamed to storage before
   * the handler runs; the service deletes them if the note is refused.
   */
  @Post('comments')
  @OpenToCustomers()
  @RateLimit('records')
  @UseInterceptors(
    FilesInterceptor('files', MAX_ATTACHMENTS_PER_NOTE, {
      storage: uploadToDisk({
        contentTypes: ATTACHMENT_TYPES,
        detectContentType: detectAttachmentType,
      }),
      limits: { fileSize: MAX_ATTACHMENT_SIZE, files: MAX_ATTACHMENTS_PER_NOTE },
    }),
  )
  async create(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Body() body: unknown,
    @UploadedFiles() files: StoredUpload[] | undefined,
  ) {
    // Validated here rather than by the pipe, so refused input still cleans up the files.
    const parsed = createCommentSchema.safeParse(body ?? {});
    if (!parsed.success) {
      await this.commentsService.discardUploads(files ?? []);
      throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    }
    return this.commentsService.create(user, ref, parsed.data, files ?? []);
  }

  @Get('attachments/:id')
  @OpenToCustomers()
  async download(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Param('id', { schema: attachmentParamsSchema }) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.commentsService.attachment(user, ref, id);
    return serveFile(this.disk, file.key, { req, res, filename: file.fileName, disposition: file.disposition });
  }
}
