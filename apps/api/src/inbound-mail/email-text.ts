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

/** The message ids this email answers, the nearest first. */
export function answers(mail: ParsedMail): string[] {
  const references = typeof mail.references === 'string' ? [mail.references] : (mail.references ?? []);
  return [...new Set([mail.inReplyTo, ...references.toReversed()].filter((id): id is string => !!id))].slice(0, 50);
}
