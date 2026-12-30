import type { ParsedMail } from 'mailparser';

/** "On Fri, 18 Dec 2026 at 19:05, FlowDesk <a@b> wrote:", over up to three lines, in the languages we meet. */
const WROTE = /^((on|le|el|il)\b[\s\S]{0,300}\s(wrote|a écrit|escribió|ha scritto)\s*|(am|op)\b[\s\S]{0,200}\s(schrieb|schreef)\b[\s\S]{0,200}):\s*$/i;
const DIVIDERS = [
  /^-{2,}\s*(original message|forwarded message|ursprüngliche nachricht|message d'origine)\s*-{2,}$/i,
  /^_{20,}$/,
  /^begin forwarded message:$/i,
];
/** Outlook's header block above what it quotes. */
const QUOTED_HEADER = /^\*?(from|von|de)\s*:\*?\s.+/i;
const QUOTED_HEADER_NEXT = /^\*?(sent|date|to|subject|gesendet|datum|an|betreff|envoyé|à|objet)\s*:\*?\s/i;
const SENT_FROM = /^(sent from (my|outlook|mail|yahoo)\b.*|get outlook for (ios|android).*|von meinem \S+ gesendet.*|envoyé de mon .*)$/i;

/**
 * What someone wrote: without the signature, and for a reply without the message they answered.
 * A new ticket keeps quoted text, since a forwarded message is often the whole point.
 */
export function ownText(text: string, { reply }: { reply: boolean }) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/[\u200b\ufeff]/g, '').split('\n');
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    // RFC 3676's signature line, or a phone's own.
    if (lines[i] === '-- ' || line === '--' || SENT_FROM.test(line)) {
      // Above a forwarded message, a signature ends the sender's words but not the email.
      if (!reply && lines.slice(i).some((l) => DIVIDERS.some((d) => d.test(l.trim())))) continue;
      end = i;
      break;
    }
    if (!reply) continue;
    const quotedHeader = QUOTED_HEADER.test(line) && lines.slice(i + 1, i + 4).some((l) => QUOTED_HEADER_NEXT.test(l.trim()));
    const wrote = [1, 2, 3].some((n) => WROTE.test(lines.slice(i, i + n).join(' ').trim()));
    if (DIVIDERS.some((d) => d.test(line)) || quotedHeader || wrote) {
      end = i;
      break;
    }
  }
  const own = lines.slice(0, end);
  return (reply ? own.filter((l) => !l.startsWith('>')) : own)
    .join('\n')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The subject as a ticket title: no "Re:" or "Fwd:". */
export const plainSubject = (subject: string | undefined) =>
  (subject ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^(\s*(re|fw|fwd|aw|wg|sv|vs|tr|rv)\s*(\[\d+\])?\s*:\s*)+/i, '')
    .trim();

/** The ticket a subject names the way our emails do: [INC0001234]. */
export const numberIn = (subject: string | undefined) => /\[((?:INC|REQ)\d{7,})\]/i.exec(subject ?? '')?.[1].toUpperCase() ?? null;

const header = (mail: ParsedMail, name: string) => {
  // The first one is the last server's, the only one a sender can't have written.
  const line = mail.headerLines.find((h) => h.key === name)?.line ?? '';
  return line.slice(line.indexOf(':') + 1).replace(/\s+/g, ' ').trim().toLowerCase();
};

/** Why an email is none of a person's doing, or not to be trusted; null when it's to be handled. */
export function ignoreReason(mail: ParsedMail, own: string[]): string | null {
  const from = mail.from?.value ?? [];
  const address = from[0]?.address?.toLowerCase();
  if (from.length !== 1 || !address) return 'No single sender';
  if (own.includes(address)) return 'Sent by FlowDesk itself';
  const auto = header(mail, 'auto-submitted');
  if (auto && auto !== 'no') return 'Automatic reply or notification';
  if (['bulk', 'list', 'junk', 'auto_reply'].includes(header(mail, 'precedence'))) return 'Bulk or list email';
  if (header(mail, 'list-id') || header(mail, 'list-unsubscribe')) return 'Bulk or list email';
  if (['x-autoreply', 'x-autorespond', 'x-auto-reply'].some((h) => header(mail, h))) return 'Automatic reply or notification';
  if (header(mail, 'return-path') === '<>' || /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/.test(address)) return 'Bounce or no-reply address';
  if (header(mail, 'content-type').startsWith('multipart/report')) return 'Delivery report';
  if (/\bdmarc=fail\b/.test(header(mail, 'authentication-results'))) return 'The sender’s address failed the mail server’s check (DMARC)';
  return null;
}

/** Without quoted strings and comments: those can hold anything the sender wrote, "dmarc=pass" included. */
const plain = (line: string) => {
  let depth = 0;
  let quoted = false;
  let bare = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && (quoted || depth)) i++;
    else if (quoted) quoted = c !== '"';
    else if (c === '(') depth++;
    else if (depth) depth -= c === ')' ? 1 : 0;
    else if (c === '"') quoted = true;
    else bare += c;
  }
  return bare.replace(/\s+/g, ' ').trim().toLowerCase();
};
const domainOf = (value: string | undefined) => value?.slice(value.lastIndexOf('@') + 1).replace(/\.$/, '') ?? '';
/** The same domain, or one under the other, as DMARC's relaxed alignment. */
const aligned = (a: string, b: string) => a.includes('.') && b.includes('.') && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

/**
 * Whether the workspace's own mail server vouches for the address in From, which anyone can write.
 * Only the results that server wrote count: a sender can add some under any other name, and the
 * newest of its name is on top. `server` is the name on the first one, to tell the admin.
 */
export function senderCheck(mail: ParsedMail, authServer: string | null): { ok: boolean; server: string | null } {
  const results = mail.headerLines
    .filter((h) => h.key === 'authentication-results')
    .map((h) => plain(h.line.slice(h.line.indexOf(':') + 1)).split(';').map((p) => p.trim()))
    .map(([server, ...checks]) => ({ server: server.split(' ')[0], checks }));
  const own = authServer && results.find((r) => r.server === authServer.toLowerCase());
  if (!own) return { ok: false, server: results[0]?.server || null };
  const from = domainOf(mail.from?.value[0]?.address?.toLowerCase());
  const passed = (method: string) => own.checks.filter((c) => new RegExp(`^${method}(/\\d+)?\\s*=\\s*pass(\\s|$)`).test(c));
  const property = (check: string, name: string) => domainOf(new RegExp(`\\s${name.replace('.', '\\.')}\\s*=\\s*(\\S+)`).exec(check)?.[1]);
  const ok =
    passed('dmarc').some((c) => !property(c, 'header.from') || property(c, 'header.from') === from) ||
    passed('dkim').some((c) => aligned(property(c, 'header.d') || property(c, 'header.i'), from)) ||
    passed('spf').some((c) => aligned(property(c, 'smtp.mailfrom'), from));
  return { ok, server: own.server };
}

/** The message ids this email answers, the nearest first. */
export function answers(mail: ParsedMail): string[] {
  const references = typeof mail.references === 'string' ? [mail.references] : (mail.references ?? []);
  return [...new Set([mail.inReplyTo, ...references.toReversed()].filter((id): id is string => !!id))].slice(0, 50);
}
