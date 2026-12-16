import { TicketMail, type TicketMailData } from './ticket.mail.js';

const data = (over: Partial<TicketMailData> = {}): TicketMailData => ({
  event: { type: 'reply', ticketId: 't', actorId: 'a', commentId: 'c' },
  recipient: { name: 'Asha' },
  ticket: { number: 'INC0001001', title: 'Mouse <b>broken</b>', priority: 'P3', requesterName: 'Ravi', groupName: 'Desktop Support', status: 'in_progress' },
  actorName: 'Meera',
  comment: '<script>alert(1)</script>',
  ...over,
});

describe('TicketMail', () => {
  it('escapes what users typed', () => {
    const { html } = new TicketMail().render(data());
    expect(String(html)).not.toContain('<script>');
    expect(String(html)).toContain('&lt;script&gt;');
    expect(String(html)).toContain('Mouse &lt;b&gt;broken&lt;/b&gt;');
  });

  it('links to the ticket in the web app', () => {
    process.env.APP_URL = 'https://desk.example.com/';
    expect(String(new TicketMail().render(data()).html)).toContain('href="https://desk.example.com/tickets/INC0001001"');
    delete process.env.APP_URL;
  });

  it('says the system closed a ticket that closed by itself', () => {
    const { subject, html } = new TicketMail().render(
      data({ event: { type: 'status', ticketId: 't', actorId: null, to: 'closed', note: null }, actorName: null }),
    );
    expect(subject).toBe('[INC0001001] Closed: Mouse <b>broken</b>');
    expect(String(html)).toContain('closed after 3 days without a reply');
  });
});
