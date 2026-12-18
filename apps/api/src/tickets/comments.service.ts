import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { StorageDisk, type StoredUpload } from '@nestjs/storage';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import { attachments, ticketComments, tickets, users } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SlaService } from '../sla/sla.service.js';
import { isStaff, type User } from '../users/user.js';
import { INLINE_TYPES } from './attachment-rules.js';
import type { CreateCommentDto } from './comments.schemas.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsService } from './tickets.service.js';

const mergedFrom = alias(tickets, 'merged_from');

const attachmentColumns = {
  id: attachments.id,
  commentId: attachments.commentId,
  fileName: attachments.fileName,
  contentType: attachments.contentType,
  sizeBytes: attachments.sizeBytes,
  createdAt: attachments.createdAt,
};

/** Replies, work notes and the files attached to them. */
@Injectable()
export class CommentsService {
  private readonly logger = new Logger(CommentsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly ticketsService: TicketsService,
    private readonly disk: StorageDisk,
    private readonly slaService: SlaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Adds a reply or work note with its files. The files are already on disk
   * (multer streams them before the handler runs), so any refusal deletes them.
   */
  async create(user: User, ref: string, input: CreateCommentDto, files: StoredUpload[]) {
    try {
      const ticket = await this.ticketFor(user, ref);
      await this.authorizationService.authorize(TicketPolicy, input.internal ? 'addWorkNote' : 'comment', user, ticket);
      if (!input.body && !files.length) throw new BadRequestException('Write a message or attach a file');

      const id = await this.db.transaction(async (tx) => {
        const [comment] = await tx
          .insert(ticketComments)
          .values({ ticketId: ticket.id, authorId: user.id, body: input.body, internal: input.internal })
          .returning({ id: ticketComments.id });
        if (!input.internal) {
          await this.notifications.notify(tx, { type: 'reply', ticketId: ticket.id, actorId: user.id, commentId: comment.id });
        }
        if (files.length) {
          await tx.insert(attachments).values(
            files.map((f) => ({
              ticketId: ticket.id,
              commentId: comment.id,
              fileName: safeFileName(f.originalname),
              contentType: f.contentType,
              sizeBytes: f.size,
              storageKey: f.key,
              uploadedById: user.id,
            })),
          );
        }
        // The desk's first public reply is the first response (measured by SLAs, ITSM-10).
        if (!input.internal && isStaff(user) && !ticket.firstRespondedAt) {
          const now = new Date();
          const first = await tx
            .update(tickets)
            .set({ firstRespondedAt: now })
            .where(and(eq(tickets.id, ticket.id), isNull(tickets.firstRespondedAt)))
            .returning({ id: tickets.id });
          if (first.length) await this.slaService.stopResponse(tx, ticket.id, now);
        }
        return comment.id;
      });
      const [created] = (await this.list(user, ticket.id)).filter((c) => c.id === id);
      return created;
    } catch (error) {
      await this.discardUploads(files);
      throw error;
    }
  }

  /** The ticket's conversation, oldest first; work notes only for staff. */
  async list(user: User, ref: string) {
    const ticket = await this.ticketFor(user, ref);
    const seesNotes = await this.authorizationService.can(TicketPolicy, 'readWorkNotes', user, ticket);
    const rows = await this.db
      .select({
        id: ticketComments.id,
        body: ticketComments.body,
        internal: ticketComments.internal,
        createdAt: ticketComments.createdAt,
        author: { id: users.id, name: users.name },
        /** The duplicate it came from, when that was merged into this ticket. */
        mergedFrom: mergedFrom.number,
      })
      .from(ticketComments)
      .innerJoin(users, eq(users.id, ticketComments.authorId))
      .leftJoin(mergedFrom, eq(mergedFrom.id, ticketComments.mergedFromId))
      .where(and(eq(ticketComments.ticketId, ticket.id), seesNotes ? undefined : eq(ticketComments.internal, false)))
      .orderBy(asc(ticketComments.createdAt));
    const files = rows.length
      ? await this.db
          .select(attachmentColumns)
          .from(attachments)
          .where(inArray(attachments.commentId, rows.map((r) => r.id)))
          .orderBy(asc(attachments.createdAt))
      : [];
    return rows.map((r) => ({
      ...r,
      attachments: files.filter((f) => f.commentId === r.id).map(({ commentId: _c, ...f }) => f),
    }));
  }

  /** One attachment to download, if the caller may see it. */
  async attachment(user: User, ref: string, attachmentId: string) {
    const ticket = await this.ticketFor(user, ref);
    const [row] = await this.db
      .select({ file: attachments, internal: ticketComments.internal })
      .from(attachments)
      .leftJoin(ticketComments, eq(ticketComments.id, attachments.commentId))
      .where(and(eq(attachments.id, attachmentId), eq(attachments.ticketId, ticket.id)));
    if (!row) throw new NotFoundException('Attachment not found');
    // A file on a work note doesn't exist, as far as a requester can tell.
    if (row.internal && !(await this.authorizationService.can(TicketPolicy, 'readWorkNotes', user, ticket))) {
      throw new NotFoundException('Attachment not found');
    }
    return {
      key: row.file.storageKey,
      fileName: row.file.fileName,
      disposition: INLINE_TYPES.includes(row.file.contentType) ? ('inline' as const) : ('attachment' as const),
    };
  }

  /** The visible ticket row, or 404 (TicketsService decides visibility). */
  private async ticketFor(user: User, ref: string) {
    const { id } = await this.ticketsService.findOne(user, ref);
    return this.ticketsService.row(id);
  }

  /** Deletes stored uploads whose note was refused. */
  async discardUploads(files: StoredUpload[]) {
    if (!files.length) return;
    try {
      await this.disk.delete(files.map((f) => f.key));
    } catch (error) {
      this.logger.warn(`Could not delete refused uploads: ${String(error)}`);
    }
  }
}

/** Keeps the name readable but drops path parts and control characters. */
function safeFileName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = base.split('').filter((c) => c.charCodeAt(0) > 0x1f && c !== '\u007f').join('').trim().slice(0, 255);
  return clean || 'attachment';
}

