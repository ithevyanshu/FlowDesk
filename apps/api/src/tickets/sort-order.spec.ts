import { PgDialect } from 'drizzle-orm/pg-core';
import { tickets } from '../database/schema.js';
import { sortOrder } from './tickets.service.js';

const dialect = new PgDialect();
const render = (query: { sort?: string; dir?: 'asc' | 'desc' }) => {
  const order = sortOrder({ title: tickets.title }, tickets.custom, query);
  return order && dialect.sqlToQuery(order);
};

describe('sortOrder', () => {
  it('sorts by a known column either way, empty values last', () => {
    expect(render({ sort: 'title' })?.sql).toBe('"tickets"."title" asc nulls last');
    expect(render({ sort: 'title', dir: 'desc' })?.sql).toBe('"tickets"."title" desc nulls last');
  });

  it('sorts an added column by its value, passed as a parameter', () => {
    const q = render({ sort: 'u_asset_tag' });
    expect(q?.sql).toBe('("tickets"."custom" ->> $1) asc nulls last');
    expect(q?.params).toEqual(['u_asset_tag']);
  });

  it('keeps the default order for no column or an unknown one', () => {
    expect(render({})).toBeUndefined();
    expect(render({ sort: 'password_hash' })).toBeUndefined();
  });
});
