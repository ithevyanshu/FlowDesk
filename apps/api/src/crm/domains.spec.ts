import { cleanDomain, isPublicDomain, workDomain } from './domains.js';

describe('company domains', () => {
  it.each([
    ['acme.com', 'acme.com'],
    [' @Acme.COM ', 'acme.com'],
    ['https://www.acme.co.in/about?x=1', 'acme.co.in'],
    ['http://acme.com:8080', 'acme.com'],
    ['ravi@mail.acme.com', 'mail.acme.com'],
  ])('reads %s as %s', (text, domain) => expect(cleanDomain(text)).toBe(domain));

  it.each(['', 'acme', 'acme corp.com', '-acme.com', '10.0.0.1', 'a..com'])('refuses “%s”', (text) => expect(cleanDomain(text)).toBeNull());

  it('says where someone works, unless the address is a public one', () => {
    expect(workDomain('ravi@acme.com')).toBe('acme.com');
    expect(workDomain('ravi@gmail.com')).toBeNull();
    expect(isPublicDomain('outlook.com')).toBe(true);
  });
});
