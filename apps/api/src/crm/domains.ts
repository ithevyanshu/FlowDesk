// The domains a company's people email from. Pure: no I/O.

/** Anyone can have an address at these, so one says nothing about where a person works. */
const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.in', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.in', 'msn.com',
  'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com', 'rediffmail.com', 'rediff.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'zohomail.com', 'zohomail.in',
  'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'yandex.com', 'yandex.ru', 'mail.ru', 'fastmail.com', 'hey.com',
  'tutanota.com', 'qq.com', '163.com', '126.com', 'example.invalid',
]);

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export const isPublicDomain = (domain: string) => PUBLIC_DOMAINS.has(domain);

/** "https://www.Acme.com/about", "@acme.com" and "Acme.com" are all acme.com. Null when it isn't a domain. */
export function cleanDomain(text: string) {
  const domain = text
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^.*@/, '')
    .replace(/[/?#:].*$/, '')
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  return DOMAIN.test(domain) ? domain : null;
}

/** The domain of an email address when it says where the person works: null for public ones. */
export function workDomain(email: string) {
  const domain = cleanDomain(email.slice(email.lastIndexOf('@') + 1));
  return domain && !isPublicDomain(domain) ? domain : null;
}
