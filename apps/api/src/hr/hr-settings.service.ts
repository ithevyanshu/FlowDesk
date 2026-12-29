import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { businessCalendars, holidays, hrSettings, leaveEntries } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import type { WorkCalendar } from './leave/leave-days.js';
import { logHr, type Tx } from './hr-people.service.js';

export type HrSettings = typeof hrSettings.$inferSelect;
type Counter = 'leaveCounter' | 'openingCounter';

/** How this workspace runs HR, and the calendars its people follow. */
@Injectable()
export class HrSettingsService {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  async get(tx: Pick<Db, 'select' | 'insert'> = this.db): Promise<HrSettings> {
    const read = async () => (await tx.select().from(hrSettings).where(inOrg(hrSettings.orgId)))[0];
    const found = await read();
    if (found) return found;
    await tx.insert(hrSettings).values({ orgId: orgId() }).onConflictDoNothing();
    return (await read())!;
  }

  async update(user: User, input: Partial<Omit<HrSettings, 'orgId' | 'updatedAt' | Counter>>) {
    const before = await this.get();
    const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => input[k] !== undefined && input[k] !== before[k]);
    if (!changed.length) return before;
    if (changed.includes('calendarId') && input.calendarId) await this.checkCalendar(input.calendarId);
    if (changed.includes('leaveYearStart')) {
      // Credits are kept by leave year: moving it would give some of them twice.
      const [entry] = await this.db.select({ id: leaveEntries.id }).from(leaveEntries).where(and(inOrg(leaveEntries.orgId), eq(leaveEntries.kind, 'accrued'))).limit(1);
      if (entry) throw new ConflictException('Leave has been credited already, so the leave year can’t start in another month');
    }
    await this.db.transaction(async (tx) => {
      await tx.update(hrSettings).set(input).where(inOrg(hrSettings.orgId));
      await logHr(tx, user, 'settings_changed', null, Object.fromEntries(changed.map((k) => [k, { from: before[k], to: input[k] }])));
    });
    return this.get();
  }

  /** The next number of one of HR's own records, in the caller's transaction. */
  async nextNumber(tx: Tx, prefix: string, counter: Counter) {
    await this.get(tx);
    const [row] = await tx.update(hrSettings).set({ [counter]: sql`${hrSettings[counter]} + 1` }).where(inOrg(hrSettings.orgId)).returning({ n: hrSettings[counter] });
    return `${prefix}${String(row.n).padStart(7, '0')}`;
  }

  // ---------------------------------------------------------------- calendars

  /** The working days and holidays each calendar has. One with no calendar of its own follows the workspace's. */
  async calendars() {
    const settings = await this.get();
    const all = await this.db.select().from(businessCalendars).where(inOrg(businessCalendars.orgId)).orderBy(asc(businessCalendars.name));
    const days = all.length ? await this.db.select().from(holidays).where(inArray(holidays.calendarId, all.map((c) => c.id))) : [];
    const byId = new Map(all.map((c) => [c.id, { ...c, holidays: new Map(days.filter((d) => d.calendarId === c.id).map((d) => [d.date, d.name])) }]));
    const usual = (settings.calendarId && byId.get(settings.calendarId)) || byId.values().next().value;
    if (!usual) throw new BadRequestException('This workspace has no business calendar, so there are no working days to count');
    return { all: [...byId.values()], usual, of: (id: string | null): WorkCalendar & (typeof all)[number] => (id && byId.get(id)) || usual };
  }

  async listCalendars() {
    const { all, usual } = await this.calendars();
    return all.map(({ orgId: _org, holidays: days, ...c }) => ({ ...c, usual: c.id === usual.id, holidays: [...days].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date)) }));
  }

  async addCalendar(user: User, { name, days }: { name: string; days: number[] }) {
    const { usual } = await this.calendars();
    const [same] = await this.db.select({ id: businessCalendars.id }).from(businessCalendars).where(and(inOrg(businessCalendars.orgId), sql`lower(${businessCalendars.name}) = lower(${name})`));
    if (same) throw new ConflictException('There’s a calendar with that name already');
    const { start, end } = usual.workingHours[0] ?? { start: '09:00', end: '18:00' };
    await this.db.transaction(async (tx) => {
      await tx.insert(businessCalendars).values({ orgId: orgId(), name, timeZone: usual.timeZone, workingHours: [...new Set(days)].sort().map((day) => ({ day, start, end })) });
      await logHr(tx, user, 'calendar_added', null, { name: { from: null, to: name } });
    });
    return this.listCalendars();
  }

  async setHoliday(user: User, calendarId: string, day: string, name: string | null) {
    const calendar = await this.checkCalendar(calendarId);
    await this.db.transaction(async (tx) => {
      const mine = and(eq(holidays.calendarId, calendarId), eq(holidays.date, day));
      const [before] = await tx.select().from(holidays).where(mine);
      if (name) await tx.insert(holidays).values({ calendarId, date: day, name }).onConflictDoUpdate({ target: [holidays.calendarId, holidays.date], set: { name } });
      else await tx.delete(holidays).where(mine);
      if (before?.name !== (name ?? undefined)) await logHr(tx, user, 'holiday_changed', null, { [`${calendar.name}, ${day}`]: { from: before?.name ?? null, to: name } });
    });
    return this.listCalendars();
  }

  private async checkCalendar(id: string) {
    const [calendar] = await this.db.select().from(businessCalendars).where(and(eq(businessCalendars.id, id), inOrg(businessCalendars.orgId)));
    if (!calendar) throw new NotFoundException('No such calendar');
    return calendar;
  }
}
