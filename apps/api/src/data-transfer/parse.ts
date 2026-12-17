// Reads an uploaded file into a header row and rows of text cells. Pure: no I/O.
import { parseCsv } from '../users/user-import.js';

export const IMPORT_FORMATS = ['csv', 'xml'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

/** Most rows one import takes, and the most characters in one file. */
export const MAX_IMPORT_ROWS = 2_000;
export const MAX_IMPORT_CHARS = 5_000_000;

export interface Sheet {
  /** Column names, as the file has them. */
  headers: string[];
  /** One object per row: header → text. Lists (XML <item>s) are joined with "; ". */
  rows: Record<string, string>[];
}

export class ParseError extends Error {}

/** A spreadsheet's formula guard, written by our export: "'=x" came from "=x". */
const unguard = (text: string) =>
  /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text;

export function parseSheet(format: ImportFormat, text: string): Sheet {
  if (text.length > MAX_IMPORT_CHARS)
    throw new ParseError('The file is too big: up to 5 MB.');
  const sheet = format === 'csv' ? fromCsv(text) : fromXml(text);
  if (!sheet.rows.length) throw new ParseError('The file has no rows.');
  if (sheet.rows.length > MAX_IMPORT_ROWS)
    throw new ParseError(
      `The file has ${sheet.rows.length} rows; one import takes up to ${MAX_IMPORT_ROWS}.`,
    );
  return sheet;
}

function fromCsv(text: string): Sheet {
  const [head, ...body] = parseCsv(text);
  if (!head) throw new ParseError('The file is empty.');
  const headers = head.map((h) => h.trim());
  if (headers.some((h) => !h))
    throw new ParseError('Every column needs a name in the first row.');
  if (new Set(headers.map((h) => h.toLowerCase())).size !== headers.length)
    throw new ParseError('Two columns have the same name.');
  return {
    headers,
    rows: body.map((cells) =>
      Object.fromEntries(
        headers.map((h, i) => [h, unguard((cells[i] ?? '').trim())]),
      ),
    ),
  };
}

// ——— XML ———
// A strict reader for row-shaped files: a root element, then one element per row, then one element
// per field (text, or <item>s for a list). FlowDesk's own exports have this shape, as do most
// "export to XML" files. No DTDs or entity declarations (so no XXE or entity bombs), no namespaces,
// attributes ignored. Character references and the five standard entities are decoded.

interface XmlElement {
  name: string;
  children: XmlElement[];
  text: string;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decode(text: string) {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,
    (whole, ref: string) => {
      if (ref[0] === '#') {
        const code =
          ref[1] === 'x' || ref[1] === 'X'
            ? parseInt(ref.slice(2), 16)
            : parseInt(ref.slice(1), 10);
        if (!Number.isFinite(code) || code > 0x10ffff)
          throw new ParseError(`Bad character reference ${whole}`);
        return String.fromCodePoint(code);
      }
      const named = NAMED[ref];
      if (named === undefined)
        throw new ParseError(
          `Unknown entity ${whole}: only &amp; &lt; &gt; &quot; &apos; are allowed.`,
        );
      return named;
    },
  );
}

function readXml(src: string): XmlElement {
  const text = src.replace(/^\uFEFF/, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new ParseError(
      'XML with a DOCTYPE or entity declarations isn’t accepted.',
    );
  const root: XmlElement = { name: '#document', children: [], text: '' };
  const stack: XmlElement[] = [root];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    const chunk = lt === -1 ? text.slice(i) : text.slice(i, lt);
    if (chunk) {
      if (stack.length === 1) {
        if (chunk.trim())
          throw new ParseError('Text outside the root element.');
      } else stack[stack.length - 1].text += decode(chunk);
    }
    if (lt === -1) break;
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt);
      if (end === -1) throw new ParseError('Unclosed <?…?>.');
      i = end + 2;
    } else if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt);
      if (end === -1) throw new ParseError('Unclosed comment.');
      i = end + 3;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt);
      if (end === -1) throw new ParseError('Unclosed CDATA section.');
      if (stack.length === 1)
        throw new ParseError('Text outside the root element.');
      stack[stack.length - 1].text += text.slice(lt + 9, end);
      i = end + 3;
    } else if (text.startsWith('</', lt)) {
      const end = text.indexOf('>', lt);
      const name = text.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (end === -1 || !open || open.name !== name || stack.length === 0)
        throw new ParseError(`Mismatched closing tag </${name}>.`);
      i = end + 1;
    } else {
      const end = text.indexOf('>', lt);
      if (end === -1) throw new ParseError('Unclosed tag.');
      const raw = text.slice(lt + 1, end);
      const selfClosing = raw.endsWith('/');
      const name = /^[A-Za-z_][\w.-]*(?::[\w.-]+)?/.exec(raw)?.[0];
      if (!name) throw new ParseError('Bad tag name.');
      if (stack.length === 1 && root.children.length)
        throw new ParseError('More than one root element.');
      if (stack.length > 6)
        throw new ParseError('The XML nests too deeply for rows of fields.');
      const element: XmlElement = { name, children: [], text: '' };
      stack[stack.length - 1].children.push(element);
      if (!selfClosing) stack.push(element);
      i = end + 1;
    }
  }
  if (stack.length !== 1 || root.children.length !== 1)
    throw new ParseError('The XML isn’t complete: a tag is left open.');
  return root.children[0];
}

function fromXml(text: string): Sheet {
  const top = readXml(text);
  const headers: string[] = [];
  const rows = top.children.map((row) => {
    const out: Record<string, string> = {};
    for (const field of row.children) {
      if (!headers.includes(field.name)) headers.push(field.name);
      out[field.name] = field.children.length
        ? field.children.map((item) => item.text.trim()).join('; ')
        : field.text.trim();
    }
    return out;
  });
  return {
    headers,
    rows: rows.map((r) =>
      Object.fromEntries(headers.map((h) => [h, r[h] ?? ''])),
    ),
  };
}
