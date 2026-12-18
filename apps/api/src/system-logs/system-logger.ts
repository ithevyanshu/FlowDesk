import {
  ConsoleLogger,
  Injectable,
  type LogLevel,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { lt } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import {
  SYSTEM_LOG_LEVELS,
  systemLogs,
  type SystemLogLevel,
} from '../database/schema.js';
import { currentOrg } from '../tenancy/tenant.js';

type Entry = typeof systemLogs.$inferInsert;

/** Nest's own start-up chatter (modules loaded, routes mapped): never stored, at any level. */
const STARTUP = new Set([
  'NestFactory',
  'InstanceLoader',
  'RoutesResolver',
  'RouterExplorer',
  'NestApplication',
]);
const MAX_QUEUE = 1000;
const BATCH = 100;
const FLUSH_MS = 2000;
const PURGE_MS = 60 * 60 * 1000;

/** The most detailed level stored: SYSTEM_LOG_LEVEL, warn by default. */
export function storedLevels(): Set<SystemLogLevel> {
  const wanted = (process.env.SYSTEM_LOG_LEVEL ?? 'warn') as SystemLogLevel;
  const upTo = SYSTEM_LOG_LEVELS.indexOf(
    SYSTEM_LOG_LEVELS.includes(wanted) ? wanted : 'warn',
  );
  return new Set(SYSTEM_LOG_LEVELS.slice(0, upTo + 1));
}

export const keepDays = () => {
  const days = Number(process.env.SYSTEM_LOG_DAYS ?? 30);
  return Number.isFinite(days) && days >= 1 ? Math.floor(days) : 30;
};

const text = (value: unknown) => {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

/**
 * Nest's console logger that also keeps what it prints in system_logs, so problems can be found
 * later from the app. Entries queue in memory and are written in batches; if the database can't
 * take them they are dropped, with a line on the console, so logging never breaks a request.
 */
@Injectable()
export class SystemLogger
  extends ConsoleLogger
  implements OnApplicationShutdown
{
  private queue: Entry[] = [];
  private dropped = 0;
  private flushing: Promise<void> | null = null;
  private readonly timer: NodeJS.Timeout;
  private lastPurge = 0;
  private readonly levels = storedLevels();

  constructor(@InjectDrizzle() private readonly db: Db) {
    super();
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  protected printMessages(
    messages: unknown[],
    context = '',
    logLevel: LogLevel = 'log',
    writeStreamType?: 'stdout' | 'stderr',
    errorStack?: unknown,
    params?: Record<string, unknown>,
  ) {
    super.printMessages(
      messages,
      context,
      logLevel,
      writeStreamType,
      errorStack,
      params,
    );
    if (!this.levels.has(logLevel) || STARTUP.has(context)) return;
    const firstError = messages.find((m): m is Error => m instanceof Error);
    const stack =
      typeof errorStack === 'string' ? errorStack : (firstError?.stack ?? null);
    this.enqueue({
      level: logLevel,
      context: context.slice(0, 200),
      message: messages.map(text).join(' ').slice(0, 4000) || '(empty)',
      stack: stack ? stack.slice(0, 8000) : null,
      orgId: currentOrg() ?? null,
      at: new Date(),
    });
  }

  private enqueue(entry: Entry) {
    if (this.queue.length >= MAX_QUEUE) {
      this.queue.shift();
      this.dropped++;
    }
    this.queue.push(entry);
    if (this.queue.length >= BATCH) void this.flush();
  }

  /** Writes what's queued. Resolves once it's in the table (or dropped). */
  async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      while (this.queue.length) {
        const batch = this.queue.splice(0, BATCH);
        try {
          await this.db.insert(systemLogs).values(batch);
        } catch (e) {
          this.dropped += batch.length;
          // Straight to the console: logging this through the logger would loop.
          process.stderr.write(
            `[SystemLogger] ${batch.length} log entries not stored: ${e instanceof Error ? e.message : String(e)}\n`,
          );
          break;
        }
      }
      if (this.dropped) {
        const n = this.dropped;
        this.dropped = 0;
        await this.db
          .insert(systemLogs)
          .values({
            level: 'warn',
            context: 'SystemLogger',
            message: `${n} log entries were dropped: too many at once, or the database was unreachable`,
          })
          .catch(() => undefined);
      }
      if (Date.now() - this.lastPurge > PURGE_MS) {
        this.lastPurge = Date.now();
        await this.db
          .delete(systemLogs)
          .where(
            lt(
              systemLogs.at,
              new Date(Date.now() - keepDays() * 24 * 60 * 60 * 1000),
            ),
          )
          .catch(() => undefined);
      }
    })().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.flush();
  }
}
