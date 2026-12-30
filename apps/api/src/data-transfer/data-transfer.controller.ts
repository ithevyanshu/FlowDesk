import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { timeRangeSchema } from '../time/time.schemas.js';
import { listAssetsSchema } from '../assets/assets.schemas.js';
import { listCompaniesSchema, listContactsSchema } from '../crm/crm.schemas.js';
import { listDocumentsSchema } from '../billing/billing.schemas.js';
import { listDealsSchema } from '../crm/deals.schemas.js';
import { listChangesSchema } from '../changes/changes.schemas.js';
import { listProblemsSchema } from '../problems/problems.schemas.js';
import { listSubtasksSchema } from '../subtasks/subtasks.schemas.js';
import { listTicketsSchema } from '../tickets/tickets.schemas.js';
import type { User } from '../users/user.js';
import {
  EXPORT_TABLES,
  ExportService,
  type ExportTable,
} from './export.service.js';
import { EXPORT_FORMATS } from './formats.js';
import {
  IMPORT_TABLES,
  ImportService,
  MATCH_MODES,
  type ImportTable,
} from './import.service.js';
import { IMPORT_FORMATS, MAX_IMPORT_CHARS } from './parse.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

const formatSchema = z.enum(EXPORT_FORMATS).default('csv');

const importSchema = z
  .object({
    format: z.enum(IMPORT_FORMATS),
    /** The file's text. */
    content: z.string().max(MAX_IMPORT_CHARS),
    filename: z.string().max(200).optional(),
    /** Column name → field key, or '' to ignore it. Leave out for the suggested mapping. */
    mapping: z.record(z.string().max(200), z.string().max(60)).optional(),
    match: z.enum(MATCH_MODES).default('key'),
    /** True (the default) only says what each row would do. */
    dryRun: z.boolean().default(true),
    skipErrors: z.boolean().default(false),
    notify: z.boolean().default(false),
  })
  .strict();
/** Each list's own filters: ticket and subtask statuses differ. Other tables export whole. */
const ticketFilters = listTicketsSchema.omit({
  page: true,
  pageSize: true,
  type: true,
});
const subtaskFilters = listSubtasksSchema.omit({ page: true, pageSize: true });
const assetFilters = listAssetsSchema.omit({ page: true, pageSize: true });
const companyFilters = listCompaniesSchema.omit({ page: true, pageSize: true });
const contactFilters = listContactsSchema.omit({ page: true, pageSize: true });
const dealFilters = listDealsSchema.omit({ page: true, pageSize: true });
const documentFilters = listDocumentsSchema.omit({ page: true, pageSize: true });
const changeFilters = listChangesSchema.omit({ page: true, pageSize: true });
const problemFilters = listProblemsSchema.omit({ page: true, pageSize: true });

function filtersFor(table: ExportTable, query: Record<string, unknown>) {
  const { format: _f, ...rest } = query;
  const schema =
    table === 'incidents' || table === 'requests'
      ? ticketFilters
      : table === 'subtasks'
        ? subtaskFilters
        : table === 'problems'
          ? problemFilters
          : table === 'changes'
            ? changeFilters
            : table === 'assets'
              ? assetFilters
              : table === 'companies'
                ? companyFilters
                : table === 'contacts'
                  ? contactFilters
                  : table === 'deals'
                    ? dealFilters
                    : table === 'quotes' || table === 'invoices'
                      ? documentFilters
                      : table === 'time'
                        ? timeRangeSchema
                        : z.object({});
  const parsed = schema.safeParse(rest);
  if (!parsed.success)
    throw new BadRequestException(
      parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    );
  return parsed.data;
}

/**
 * Files in and out: downloads of a table's rows as CSV, XML or JSON, and imports of CSV or XML.
 * The services check who may read and write what.
 */
@Controller()
@Can.Anyone()
export class DataTransferController {
  constructor(
    private readonly exports: ExportService,
    private readonly imports: ImportService,
  ) {}

  /** GET /api/export/incidents?format=csv&status=new,assigned: the list's filters apply. */
  @Get('export/:table')
  async export(
    @CurrentUser() user: User,
    @Param('table', { schema: z.enum(EXPORT_TABLES) }) table: ExportTable,
    @Query() query: Record<string, unknown>,
  ) {
    const format = formatSchema.safeParse(query.format);
    if (!format.success)
      throw new BadRequestException('format: use csv, xml or json');
    const file = await this.exports.export(
      user,
      table,
      format.data,
      filtersFor(table, query),
    );
    return new Response(file.body, {
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.filename}"`,
        'Cache-Control': 'no-store',
        'X-Row-Count': String(file.rows),
      },
    });
  }

  /**
   * POST /api/import/groups {format, content, match, dryRun}: a dry run (the default) returns the
   * columns, the mapping used (suggested when none is given) and what each row would do; with
   * dryRun false it imports and records the import.
   */
  @Post('import/:table')
  @HttpCode(200)
  @RateLimit('records')
  import(
    @CurrentUser() user: User,
    @Param('table', { schema: z.enum(IMPORT_TABLES) }) table: ImportTable,
    @Body({ schema: importSchema }) body: z.infer<typeof importSchema>,
  ) {
    return this.imports.run(user, table, body);
  }

  /** The workspace's last 50 imports. */
  @Get('imports')
  history(@CurrentUser() user: User) {
    return this.imports.history(user);
  }
}
