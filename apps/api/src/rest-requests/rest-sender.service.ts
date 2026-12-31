import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { restCalls, restMethods, restRequests } from '../database/schema.js';
import { withOrg } from '../tenancy/tenant.js';
import { CommentsService } from '../tickets/comments.service.js';
import { UsersRepository } from '../users/users.repository.js';
import { how, RestRequestsService } from './rest-requests.service.js';
import type { Outcome } from './rest.client.js';

const KEEP_DAYS = 30;
/** Side by side, in one round. The rest wait for the next, seconds later. */
const MOST_AT_ONCE = 20;
/** Of those, for one workspace: a slow system of theirs mustn't hold up everyone's. */
const MOST_EACH = 5;
const NOTE_LENGTH = 4000;

/**
 * Sends what rules put in line. Each is sent once and never again by itself: a POST that got there
 * without its answer coming back would otherwise do its work twice.
 */
@Injectable()
export class RestSender {
  private readonly logger = new Logger(RestSender.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly requests: RestRequestsService,
    private readonly comments: CommentsService,
    private readonly users: UsersRepository,
  ) {}

  async run() {
    await this.db.delete(restCalls).where(lt(restCalls.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`));
    await this.db
      .update(restCalls)
      .set({ state: 'failed', values: {}, error: 'FlowDesk stopped while it was being sent. It may have got there' })
      .where(and(eq(restCalls.state, 'sending'), lt(restCalls.startedAt, sql`now() - interval '5 minutes'`)));
    const waiting = await this.db.execute<{ id: string }>(
      sql`select id from (select id, row_number() over (partition by org_id order by id) as turn from ${restCalls} where state = 'waiting') w where turn <= ${MOST_EACH} order by turn, id limit ${MOST_AT_ONCE}`,
    );
    const ids = waiting.rows.map((r) => Number(r.id));
    if (!ids.length) return { sent: 0 };
    // Taken before they're sent, so another round, or another server, leaves them alone.
    const taken = await this.db
      .update(restCalls)
      .set({ state: 'sending', startedAt: sql`now()` })
      .where(and(inArray(restCalls.id, ids), eq(restCalls.state, 'waiting')))
      .returning();
    await Promise.all(
      taken.map((call) =>
        withOrg(call.orgId, () => this.one(call)).catch(async (e: unknown) => {
          this.logger.error(`REST call ${call.id} failed`, e instanceof Error ? e.stack : String(e));
          const error = e instanceof HttpException ? e.message : 'Something went wrong. The system logs say what';
          await this.db.update(restCalls).set({ state: 'failed', values: {}, error }).where(eq(restCalls.id, call.id));
        }),
      ),
    );
    return { sent: taken.length };
  }

  private async one(call: typeof restCalls.$inferSelect) {
    const [row] = await this.db
      .select({ request: restRequests, method: restMethods })
      .from(restMethods)
      .innerJoin(restRequests, eq(restRequests.id, restMethods.requestId))
      .where(eq(restMethods.id, call.methodId));
    if (!row) return;
    const { outcome } = await this.requests.call(row.request, row.method, call.values);
    await this.db
      .update(restCalls)
      .set({ ...how(outcome), values: {} })
      .where(eq(restCalls.id, call.id));
    if (call.note && call.record) await this.note(call, `${row.request.name}, ${row.method.name}`, outcome);
  }

  /** As the admin the rule runs as, so it goes where they may write and nowhere else. */
  private async note(call: typeof restCalls.$inferSelect, name: string, outcome: Outcome) {
    const user = call.userId && (await this.users.findById(call.userId));
    if (!user) return;
    const said = outcome.ok ? `answered ${[outcome.answer.status, outcome.answer.statusText].join(' ').trim()}` : `got no answer. ${outcome.error}`;
    const body = outcome.ok ? (outcome.answer.body ?? '(not text)').trim() : '';
    const text = body.length > NOTE_LENGTH ? `${body.slice(0, NOTE_LENGTH)}\n(cut short)` : body;
    try {
      await this.comments.create(user, call.record, { body: [`REST request ${name} ${said}`, text].filter(Boolean).join('\n\n'), internal: true }, []);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      await this.db.update(restCalls).set({ error: `The answer couldn’t be added to the ticket: ${e.message}` }).where(eq(restCalls.id, call.id));
    }
  }
}
