import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { conditionsSql, parseConditions, type FilterFields } from './conditions.js';

const fields: FilterFields = {
  status: { kind: 'choice', expr: sql`status`, choices: ['new', 'assigned', 'in_progress'] },
  statusNote: { kind: 'text', expr: sql`status_note` },
  priority: { kind: 'choice', expr: sql`priority`, choices: ['P1', 'P2', 'P3'] },
  title: { kind: 'text', expr: sql`title` },
  opened: { kind: 'date', expr: sql`created_at` },
  due: { kind: 'day', expr: sql`due_on` },
  u_cost: { kind: 'number', expr: sql`cost` },
};
const dialect = new PgDialect();
const render = (encoded: string) => dialect.sqlToQuery(conditionsSql(parseConditions(encoded, fields), fields, 'Asia/Kolkata')!);

describe('condition filters', () => {
  it('reads fields, operators and values, with OR joining the condition before it', () => {
    expect(parseConditions('priority=P1^ORpriority=P2^titleLIKEprinter', fields)).toEqual([
      { field: 'priority', op: '=', value: 'P1', or: false },
      { field: 'priority', op: '=', value: 'P2', or: true },
      { field: 'title', op: 'LIKE', value: 'printer', or: false },
    ]);
    // The longest operator and the longest field win: <= is not < then "=5", statusNote is not status.
    expect(parseConditions('u_cost<=5^statusNoteISEMPTY', fields)).toEqual([
      { field: 'u_cost', op: '<=', value: '5', or: false },
      { field: 'statusNote', op: 'ISEMPTY', value: '', or: false },
    ]);
    expect(parseConditions('statusINnew,assigned', fields)[0]).toMatchObject({ op: 'IN', value: 'new,assigned' });
  });

  it('refuses what it cannot use, saying what is wrong', () => {
    expect(() => parseConditions('nosuch=1', fields)).toThrow(/can't read/);
    expect(() => parseConditions('priority=P9', fields)).toThrow(/no value "P9"/);
    expect(() => parseConditions('priorityLIKEP', fields)).toThrow(/can't use LIKE/);
    expect(() => parseConditions('u_cost>ten', fields)).toThrow(/isn't a number/);
    expect(() => parseConditions('openedON12/01/2026', fields)).toThrow(/isn't a date/);
    expect(() => parseConditions('title=', fields)).toThrow(/give a value/);
    expect(() => parseConditions(Array(31).fill('title=x').join('^'), fields)).toThrow(/at most 30/);
  });

  it('groups ORs inside ANDs and passes every value as a parameter', () => {
    const { sql: text, params } = render("priority=P1^ORpriority=P2^titleLIKE100%'; drop table x");
    expect(text).toBe('((priority in ($1) or priority in ($2)) and title ilike $3)');
    expect(params).toEqual(['P1', 'P2', "%100\\%'; drop table x%"]);
  });

  it('compares dates by the day they fall on in the time zone', () => {
    const { sql: text, params } = render('openedON2026-12-01^openedLASTDAYS7');
    expect(text).toBe('((created_at at time zone $1)::date = $2::date and created_at >= now() - make_interval(days => $3))');
    expect(params).toEqual(['Asia/Kolkata', '2026-12-01', 7]);
  });

  it('measures time from now, ahead and behind', () => {
    const { sql: text, params } = render('openedNEXTDAYS3^openedOLDERDAYS2^openedOLDERHOURS4^dueNEXTDAYS30^dueOLDERDAYS1');
    expect(text).toContain('created_at between now() and now() + make_interval(days => $1)');
    expect(text).toContain('created_at < now() - make_interval(days => $2)');
    expect(text).toContain('created_at < now() - make_interval(hours => $3)');
    // A day has no time of its own: it counts from today in the workspace's time zone.
    expect(text).toContain('due_on between (now() at time zone $4)::date and (now() at time zone $5)::date + $6::int');
    expect(text).toContain('due_on < (now() at time zone $7)::date - $8::int');
    expect(params).toEqual([3, 2, 4, 'Asia/Kolkata', 'Asia/Kolkata', 30, 'Asia/Kolkata', 1]);
    expect(() => parseConditions('dueOLDERHOURS4', fields)).toThrow(/can't use OLDERHOURS/);
    expect(() => parseConditions('openedOLDERHOURSx', fields)).toThrow(/number of hours/);
  });
});
