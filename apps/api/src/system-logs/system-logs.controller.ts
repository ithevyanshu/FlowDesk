import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { SYSTEM_LOG_LEVELS } from '../database/schema.js';
import type { User } from '../users/user.js';
import { SystemLogsPolicy } from './system-logs.policy.js';
import { SystemLogsService } from './system-logs.service.js';

const querySchema = z
  .object({
    level: z.enum(SYSTEM_LOG_LEVELS).optional(),
    q: z.string().max(200).optional(),
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

/** GET /api/system-logs?level=error&q=redis&before=123: what the server logged, newest first. */
@Controller('system-logs')
export class SystemLogsController {
  constructor(private readonly logs: SystemLogsService) {}

  @Get()
  @Can(SystemLogsPolicy, 'read')
  list(@CurrentUser() user: User, @Query() query: Record<string, unknown>) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success)
      throw new BadRequestException(
        `${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message}`,
      );
    return this.logs.list(user, parsed.data);
  }
}
