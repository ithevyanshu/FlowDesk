import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { dayIn, daysBefore } from '../src/crm/days.js';
import { financialYear } from '../src/billing/amounts.js';
import type { Db } from '../src/database/db.js';
import { salesDocuments } from '../src/database/schema.js';
import { createApp, createUser, mailbox, signUp, type TestUser } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

const SELLER = { name: 'Bright Works', address: '12 MG Road, Pune', gstin: '27AAPFU0939F1ZV', bank: 'HDFC 0011223344' };
const LINE = { description: 'Yearly support', code: '998313', quantity: '2', unit: 'year', price: '1500', discount: '10', taxRate: '18' };

describe('Quotes and invoices (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: string;
  let sales: TestUser;
  let colleague: TestUser;
  let agent: TestUser;
  let acme: { id: string; number: string };
  let ravi: { id: string };
  const run = randomUUID().slice(0, 8);
  const today = dayIn(new Date());
  const series = `INV-${financialYear(today)}`;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}, cookie = admin) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object = {}, cookie = admin) => send('post', path, body, cookie);
  const get = (path: string, cookie = admin) => http().get(`/api${path}`).set('Cookie', cookie);
  const workspace = async (who: string) => {
    const cookie = cookieOf(
      await signUp(app, { organisation: { name: `${who} ${run}`, kind: 'company' }, admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'billing-password-1' }, timeZone: 'Asia/Kolkata' }),
    );
    await send('patch', '/organisation', { crmEnabled: true }, cookie).expect(200);
    return cookie;
  };
  const customer = (over: object = {}) => ({ name: 'Acme Ltd', address: '1 Residency Road, Bengaluru', gstin: '', state: '29', attention: 'Ravi', email: `ravi-${run}@acme.example`, ...over });
  /** A draft with one line and a customer. */
  const draft = async (kind: 'quotes' | 'invoices', body: object = {}, cookie = admin) => {
    const made = (await post(`/billing/${kind}`, { title: 'Support', company: acme.number, contactId: ravi.id }, cookie).expect(201)).body;
    return (await send('patch', `/billing/${kind}/${made.id}`, { customer: customer(), lines: [LINE], ...body }, cookie).expect(200)).body;
  };
  const issued = async (body: object = {}) => (await post(`/billing/invoices/${(await draft('invoices', body)).id}/issue`).expect(200)).body;

  beforeAll(async () => {
    app = await createApp();
    [admin, other] = [await workspace('Bill'), await workspace('Otherbill')];
    [sales, colleague, agent] = await Promise.all([createUser(app, admin, ['sales']), createUser(app, admin, ['sales']), createUser(app, admin, ['agent'])]);
    acme = (await post('/companies', { name: `Acme ${run}`, address: 'Bengaluru' }).expect(201)).body;
    ravi = (await post('/contacts', { name: 'Ravi', email: `ravi-${run}@acme.example`, company: acme.number }).expect(201)).body;
    await send('patch', '/billing/settings', SELLER).expect(200);
  });
  afterAll(() => app.close());

  it('takes a deal through a quote to an invoice that is paid', async () => {
    const deal = (await post('/deals', { title: 'Office rollout', company: acme.number, contactId: ravi.id, value: '250000' }, sales.cookie).expect(201)).body;
    const quote = (await post('/billing/quotes', { title: 'Office rollout', deal: deal.number }, sales.cookie).expect(201)).body;
    expect(quote).toMatchObject({ number: 'QUO0001001', status: 'draft', total: '250000.00', currency: 'INR', deal: { number: deal.number }, customer: { address: 'Bengaluru', attention: 'Ravi' }, dueOn: daysBefore(today, -30) });

    // The state decides the tax: without one a quote with GST can't go.
    await post(`/billing/quotes/${quote.id}/status`, { status: 'sent' }, sales.cookie).expect(400);
    await send('patch', `/billing/quotes/${quote.number}`, { customer: customer(), lines: [LINE] }, sales.cookie)
      .expect(200)
      .expect((r) => expect(r.body).toMatchObject({ subtotal: '2700.00', total: '3186.00', taxes: [{ label: 'IGST', rate: '18', amount: '486.00' }] }));

    await post(`/billing/quotes/${quote.id}/send`, { to: `ravi-${run}@acme.example`, message: 'As we discussed' }, sales.cookie)
      .expect(200)
      .expect((r) => expect(r.body).toMatchObject({ status: 'sent', issuedOn: today }));
    const mail = mailbox(app)
      .filter({ to: `ravi-${run}@acme.example` })
      .find((m) => m.subject === 'Quote QUO0001001 from Bright Works')!;
    expect(String(mail.html)).toContain('As we discussed');
    expect(String(mail.html)).toContain('3,186.00');
    await send('patch', `/billing/quotes/${quote.id}`, { title: 'Changed' }, sales.cookie).expect(409);

    await post(`/billing/quotes/${quote.id}/invoice`).expect(409);
    await post(`/billing/quotes/${quote.id}/status`, { status: 'accepted' }, sales.cookie).expect(200);
    // Sales people see invoices for their own deals; managers make them.
    await post(`/billing/quotes/${quote.id}/invoice`, {}, sales.cookie).expect(403);
    const invoice = (await post(`/billing/quotes/${quote.id}/invoice`).expect(201)).body;
    expect(invoice).toMatchObject({ kind: 'invoice', number: null, status: 'draft', total: '3186.00', related: [{ number: 'QUO0001001' }] });
    await get(`/billing/invoices/${invoice.id}`, sales.cookie)
      .expect(200)
      .expect((r) => expect(r.body.canEdit).toBe(false));

    await post(`/billing/invoices/${invoice.id}/payments`, { amount: '1', paidOn: today, method: 'upi' }).expect(409);
    await post(`/billing/invoices/${invoice.id}/issue`).expect(200);
    const ref = (await get(`/billing/invoices/${invoice.id}`).expect(200)).body.number;
    expect(ref).toMatch(new RegExp(`^${series}-\\d{5}$`));
    expect(ref.length).toBeLessThanOrEqual(16);
    await post(`/billing/invoices/${ref}/payments`, { amount: '3186.01', paidOn: today, method: 'upi' }).expect(400);
    await post(`/billing/invoices/${ref}/payments`, { amount: '1000', paidOn: today, method: 'upi', reference: 'T1' })
      .expect(201)
      .expect((r) => expect(r.body).toMatchObject({ status: 'issued', balance: '2186.00' }));
    await post(`/billing/invoices/${ref}/cancel`, { reason: 'A mistake' }).expect(409);
    const paid = (await post(`/billing/invoices/${ref}/payments`, { amount: '2186', paidOn: today, method: 'tds' }).expect(201)).body;
    expect(paid).toMatchObject({ status: 'paid', balance: '0.00' });
    await send('delete', `/billing/invoices/${ref}/payments/${paid.payments[1].id}`)
      .expect(200)
      .expect((r) => expect(r.body).toMatchObject({ status: 'issued', balance: '2186.00' }));
    const log = (await get(`/billing/invoices/${ref}/activity`).expect(200)).body.map((a: { action: string }) => a.action);
    expect(log).toEqual(['created', 'issued', 'payment_added', 'payment_added', 'payment_removed']);
  });

  it('numbers invoices without gaps, however many are issued at once', async () => {
    const drafts = await Promise.all([1, 2, 3, 4].map(() => draft('invoices')));
    const empty = await draft('invoices', { lines: [] });
    const results = await Promise.all([...drafts, empty].map((d) => post(`/billing/invoices/${d.id}/issue`)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 400]);
    const last = await issued();
    const numbers = [...results.slice(0, 4).map((r) => r.body.number), last.number].map((n: string) => Number(n.split('-')[2])).sort((a, b) => a - b);
    expect(numbers.map((n) => n - numbers[0])).toEqual([0, 1, 2, 3, 4]);
    // Issued twice at once, it still gets one number.
    const one = await draft('invoices');
    const twice = await Promise.all([post(`/billing/invoices/${one.id}/issue`), post(`/billing/invoices/${one.id}/issue`)]);
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('keeps an issued invoice as it was', async () => {
    const invoice = await issued({ customer: customer({ state: '27' }) });
    expect(invoice.taxes.map((t: { label: string; amount: string }) => [t.label, t.amount])).toEqual([
      ['CGST', '243.00'],
      ['SGST', '243.00'],
    ]);
    await send('patch', `/billing/invoices/${invoice.id}`, { lines: [] }).expect(409);
    await send('patch', '/billing/settings', { name: 'Brighter Works' }).expect(200);
    await get(`/billing/invoices/${invoice.id}`).expect((r) => expect(r.body.seller.name).toBe('Bright Works'));
    await send('patch', '/billing/settings', { name: SELLER.name }).expect(200);
    await post(`/billing/invoices/${invoice.id}/cancel`, { reason: 'Wrong customer' })
      .expect(200)
      .expect((r) => expect(r.body).toMatchObject({ status: 'cancelled', number: invoice.number, cancelReason: 'Wrong customer' }));
  });

  it('refuses what a tax invoice can’t have', async () => {
    const { id } = await draft('invoices');
    const patch = (body: object) => send('patch', `/billing/invoices/${id}`, body).expect(400);
    await patch({ customer: customer({ gstin: '29AAPFU0939F1ZX' }) });
    await patch({ customer: customer({ state: '99' }) });
    await patch({ lines: [{ ...LINE, code: '12' }] });
    await patch({ lines: [{ ...LINE, quantity: '-1' }] });
    await patch({ lines: [{ ...LINE, price: '1.005' }] });
    await patch({ lines: [{ ...LINE, taxRate: '101' }] });
    await patch({ lines: [{ ...LINE, quantity: '999999999', price: '999999999999' }] });
    await send('patch', '/billing/settings', { prefix: 'TOOLONG' }).expect(400);
  });

  it('shows people only what they may see', async () => {
    const mine = await draft('quotes', {}, sales.cookie);
    await get(`/billing/quotes/${mine.id}`, colleague.cookie).expect(404);
    await get(`/billing/quotes/${mine.id}`, other).expect(404);
    await send('patch', `/billing/quotes/${mine.id}`, { title: 'Theirs' }, colleague.cookie).expect(404);
    await get('/billing/quotes', colleague.cookie).expect((r) => expect(r.body.total).toBe(0));
    await get('/billing/quotes', agent.cookie).expect(403);
    await get('/billing/settings', agent.cookie).expect(403);
    await send('patch', '/billing/settings', { bank: 'Mine' }, sales.cookie).expect(403);
    // An invoice isn't a quote: its number leads nowhere there.
    await get(`/billing/quotes/${(await draft('invoices')).id}`).expect(404);
  });

  it('lists, searches and exports them', async () => {
    const invoice = await issued({ title: `Late one ${run}` });
    await app.get<Db>(getDrizzleToken()).update(salesDocuments).set({ dueOn: daysBefore(today, 3) }).where(eq(salesDocuments.id, invoice.id));
    await get('/billing/invoices?late=true').expect((r) => expect(r.body.items).toMatchObject([{ number: invoice.number, late: true, balance: '3186.00' }]));
    await get(`/billing/invoices?company=${acme.number}&filter=${encodeURIComponent('total>3000')}&sort=balance&dir=desc`).expect(200);
    await get(`/search?q=${invoice.number}`).expect((r) => expect(r.body.exact).toMatchObject({ table: 'invoices', url: `/crm/invoices/${invoice.number}` }));
    await get(`/search?q=${encodeURIComponent(`Late one ${run}`)}`).expect((r) => expect(r.body.groups.map((g: { type: string }) => g.type)).toContain('invoices'));
    const csv = (await get('/export/invoices?format=csv&late=true').expect(200)).text;
    expect(csv).toContain(invoice.number);
    expect(csv.trim().split('\n')).toHaveLength(2);
    await get('/export/quotes?format=csv', agent.cookie).expect(403);
  });

  it('forgets an erased contact, and keeps the invoice', async () => {
    const invoice = await issued();
    await post(`/contacts/${ravi.id}/erase`).expect((r) => expect([200, 201, 204]).toContain(r.status));
    await get(`/billing/invoices/${invoice.id}`).expect((r) => expect(r.body).toMatchObject({ total: '3186.00', customer: { name: 'Acme Ltd', attention: '', email: '' } }));
  });
});
