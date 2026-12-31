import { excerpt, searchQuery, slugify } from './kb.service.js';

describe('knowledge base helpers', () => {
  it('builds a prefix query from words only', () => {
    expect(searchQuery("VPN won't connect")).toBe('vpn:* | won:* | connect:*');
    expect(searchQuery("'); drop table kb_articles; --")).toBe('drop:* | table:* | kb:* | articles:*');
    expect(searchQuery('Wi-Fi')).toBe('wifi:*');
    expect(searchQuery('c')).toBe('c:*');
    expect(searchQuery('!!! ???')).toBeNull();
  });

  it('makes readable slugs', () => {
    expect(slugify("Wi-Fi or VPN won't connect")).toBe('wi-fi-or-vpn-won-t-connect');
    expect(slugify('Café printer — 3rd floor')).toBe('cafe-printer-3rd-floor');
    expect(slugify('!!!')).toBe('article');
  });

  it('drops Markdown marks from excerpts and cuts at a word', () => {
    expect(excerpt('## Steps\n\n1. **Restart** the [VPN client](https://example.com).\n- Use `ping`')).toBe('Steps Restart the VPN client. Use ping');
    expect(excerpt('word '.repeat(100), 20)).toBe('word word word word…');
  });
});
