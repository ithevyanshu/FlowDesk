import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, ilike, inArray, lt, or, type SQL } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import {
  organisations,
  SYSTEM_LOG_LEVELS,
  systemLogs,
  type SystemLogLevel,
} from '../database/schema.js';
import type { User } from '../users/user.js';
import { keepDays, storedLevels } from './system-logger.js';

export interface LogQuery {
  /** This level and the more serious ones. */
  level?: SystemLogLevel;
  q?: string;
  /** Entries older than this id: the next page. */
  before?: number;
  limit: number;
}

/** Emails of the admins who see every entry, server-wide ones included (SYSTEM_LOG_ADMINS). */
export const instanceAdmins = () =>
  new Set(
    (process.env.SYSTEM_LOG_ADMINS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class SystemLogsService {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  async list(user: User, query: LogQuery) {
    const instance = instanceAdmins().has(user.email.toLowerCase());
    const where: (SQL | undefined)[] = [
      instance ? undefined : eq(systemLogs.orgId, user.orgId),
    ];
    if (query.level)
      where.push(
        inArray(
          systemLogs.level,
          SYSTEM_LOG_LEVELS.slice(
            0,
            SYSTEM_LOG_LEVELS.indexOf(query.level) + 1,
          ),
        ),
      );
    if (query.q?.trim()) {
      const like = `%${escapeLike(query.q.trim())}%`;
      where.push(
        or(ilike(systemLogs.message, like), ilike(systemLogs.context, like)),
      );
    }
    if (query.before) where.push(lt(systemLogs.id, query.before));
    const rows = await this.db
      .select({
        id: systemLogs.id,
        at: systemLogs.at,
        level: systemLogs.level,
        context: systemLogs.context,
        message: systemLogs.message,
        stack: systemLogs.stack,
        workspace: organisations.name,
      })
      .from(systemLogs)
      .leftJoin(organisations, eq(organisations.id, systemLogs.orgId))
      .where(and(...where))
      .orderBy(desc(systemLogs.id))
      .limit(query.limit + 1);
    const more = rows.length > query.limit;
    const entries = rows.slice(0, query.limit);
    return {
      scope: instance ? 'instance' : 'workspace',
      stored: [...storedLevels()],
      keepDays: keepDays(),
      entries,
      next: more ? entries.at(-1)!.id : null,
    };
  }
}
