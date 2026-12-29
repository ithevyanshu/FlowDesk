import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { StorageDisk, detectContentType } from '@nestjs/storage';
import { and, asc, desc, eq, isNull, lte, ne } from 'drizzle-orm';
import { decryptBytes, encryptBytes } from '../../assistant/secrets.js';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { employees, hrDocuments, type HrDocumentKind } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import { ATTACHMENT_TYPES, detectAttachmentType } from '../../tickets/attachment-rules.js';
import type { User } from '../../users/user.js';
import { EmployeesService } from '../employees.service.js';
import { hrPeople, logHr } from '../hr-people.service.js';
import { plusDays } from '../leave/leave-days.js';
import { documentSchema, type DocumentDto, type UpdateDocumentDto } from './documents.schemas.js';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}
/** What employees add themselves; the rest comes from HR. */
const OWN_KINDS: HrDocumentKind[] = ['identity', 'certificate', 'medical', 'other'];
const REMIND_DAYS = 30;

/**
 * Files about an employee. HR sees all of them, the employee the shared ones, nobody else any. They're
 * encrypted before they're stored, so neither the storage folder nor a copy of it can be read.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly disk: StorageDisk,
    private readonly people: EmployeesService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(user: User, ref: string) {
    const { employee, hr } = await this.whose(user, ref);
    return this.db
      .select({
        id: hrDocuments.id,
        kind: hrDocuments.kind,
        name: hrDocuments.name,
        fileName: hrDocuments.fileName,
        size: hrDocuments.size,
        shared: hrDocuments.shared,
        expiresOn: hrDocuments.expiresOn,
        uploadedBy: hrDocuments.uploadedByName,
        createdAt: hrDocuments.createdAt,
      })
      .from(hrDocuments)
      .where(and(eq(hrDocuments.employeeId, employee.id), hr ? undefined : eq(hrDocuments.shared, true)))
      .orderBy(desc(hrDocuments.createdAt));
  }

  /** `body` is checked here, so someone who may not add one hears that and nothing else. */
  async add(user: User, ref: string, body: unknown, file: UploadedFile | undefined) {
    const { employee, hr } = await this.whose(user, ref);
    const parsed = documentSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    const input = parsed.data;
    if (!hr && !OWN_KINDS.includes(input.kind)) throw new BadRequestException('HR adds that kind of document');
    await this.store(user, employee.id, { ...input, shared: hr ? input.shared : true }, file);
    return this.list(user, employee.id);
  }

  /** Used for payslips too. The type comes from the bytes, never from the name or what the browser says. */
  async store(user: User, employeeId: string, input: Omit<DocumentDto, 'expiresOn'> & { expiresOn?: string | null; period?: string }, file: UploadedFile | undefined) {
    const kept = await this.keep(file);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(hrDocuments)
          .values({ orgId: orgId(), employeeId, kind: input.kind, name: input.name, shared: input.shared, expiresOn: input.expiresOn ?? null, period: input.period ?? null, ...kept, uploadedById: user.id, uploadedByName: user.name })
          .returning({ id: hrDocuments.id });
        await logHr(tx, user, 'document_added', employeeId, { name: { from: null, to: input.name } });
        return { id: row.id, key: kept.storageKey };
      });
    } catch (e) {
      await this.discard([kept.storageKey]);
      throw e;
    }
  }

  /** Checks a file and puts it away, encrypted. The caller records it, or discards it. */
  async keep(file: UploadedFile | undefined) {
    if (!file?.buffer.length) throw new BadRequestException('Choose a file');
    // Multer reads names as Latin-1.
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200);
    const type = detectContentType(file.buffer) ?? detectAttachmentType(file.buffer, { ...file, originalname: fileName } as never);
    if (!type || !ATTACHMENT_TYPES.includes(type.split(';')[0])) throw new BadRequestException('Use a PDF, an image, a text file or an Office document');
    const key = `hr/${orgId()}/${randomUUID()}`;
    await this.disk.put(key, encryptBytes(file.buffer));
    return { fileName, mimeType: type, size: file.buffer.length, storageKey: key };
  }

  async read(key: string) {
    try {
      return decryptBytes(await this.disk.getBuffer(key));
    } catch (e) {
      this.logger.error(`HR file ${key} can’t be read`, e instanceof Error ? e.stack : String(e));
      throw new ServiceUnavailableException('This file can’t be read: it’s missing from the storage folder, or the server’s SECRETS_KEY isn’t the one it was saved with');
    }
  }

  async file(user: User, id: string) {
    const { row, hr, self } = await this.one(user, id);
    const bytes = await this.read(row.storageKey);
    if (hr && !self) await logHr(this.db, user, 'document_opened', row.employeeId, { name: { from: null, to: row.name } });
    return { bytes, fileName: row.fileName, mimeType: row.mimeType };
  }

  async update(user: User, id: string, input: UpdateDocumentDto) {
    const { row } = await this.one(user, id);
    await this.db.transaction(async (tx) => {
      await tx.update(hrDocuments).set({ ...input, ...(input.expiresOn !== undefined && input.expiresOn !== row.expiresOn && { remindedAt: null }) }).where(eq(hrDocuments.id, id));
      await logHr(tx, user, 'document_changed', row.employeeId, { name: { from: row.name, to: input.name ?? row.name } });
    });
    return this.list(user, row.employeeId);
  }

  async remove(user: User, id: string) {
    const { row } = await this.one(user, id);
    await this.db.transaction(async (tx) => {
      await tx.delete(hrDocuments).where(eq(hrDocuments.id, id));
      await logHr(tx, user, 'document_removed', row.employeeId, { name: { from: row.name, to: null } });
    });
    await this.discard([row.storageKey]);
    return this.list(user, row.employeeId);
  }

  /** Files whose rows are gone. One that can't be deleted now is in the system log, not in anyone's way. */
  async discard(keys: string[]) {
    if (keys.length) await this.disk.delete(keys).catch((e) => this.logger.error(`HR files not deleted: ${keys.join(', ')}`, e instanceof Error ? e.stack : String(e)));
  }

  /** Tells HR, once, that a document runs out within a month. */
  async remind(day = dayIn(new Date())) {
    const due = await this.db
      .select({ id: hrDocuments.id })
      .from(hrDocuments)
      .innerJoin(employees, eq(employees.id, hrDocuments.employeeId))
      .where(and(inOrg(hrDocuments.orgId), ne(employees.status, 'left'), isNull(hrDocuments.remindedAt), lte(hrDocuments.expiresOn, plusDays(day, REMIND_DAYS))))
      .orderBy(asc(hrDocuments.expiresOn));
    const userIds = await hrPeople(this.db);
    for (const { id } of due)
      await this.db.transaction(async (tx) => {
        const [mine] = await tx.update(hrDocuments).set({ remindedAt: new Date() }).where(and(eq(hrDocuments.id, id), isNull(hrDocuments.remindedAt))).returning({ id: hrDocuments.id });
        if (mine && userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'document_expiring', hrId: id, userIds });
      });
    return due.length;
  }

  async forMail(id: string) {
    const [row] = await this.db.select({ name: employees.name, number: employees.number, expiresOn: hrDocuments.expiresOn, period: hrDocuments.period }).from(hrDocuments).innerJoin(employees, eq(employees.id, hrDocuments.employeeId)).where(and(eq(hrDocuments.id, id), inOrg(hrDocuments.orgId)));
    return row;
  }

  private async whose(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only the employee and HR see these documents');
    return { employee, hr: level === 'hr', self: employee.userId === user.id };
  }

  private async one(user: User, id: string) {
    const [row] = await this.db.select().from(hrDocuments).where(and(eq(hrDocuments.id, id), inOrg(hrDocuments.orgId)));
    if (!row) throw new NotFoundException('No such document');
    const { hr, self } = await this.whose(user, row.employeeId);
    if (!hr && !row.shared) throw new NotFoundException('No such document');
    return { row, hr, self };
  }
}
