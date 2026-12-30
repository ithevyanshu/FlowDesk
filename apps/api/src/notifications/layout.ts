import { html } from '@nestjs/mail';

/** Where links in emails point: the web app. */
export const appUrl = () => (process.env.APP_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:5173').replace(/\/$/, '');

export interface EmailContent {
  subject: string;
  /** Paragraphs, as plain text. */
  lines: string[];
  /** Buttons that answer the email itself, before the one that opens the record. */
  actions?: { url: string; label: string; quiet?: boolean }[];
  /** The paragraphs after the first are someone's words, shown as a quotation. */
  quote?: boolean;
  /** Shown after the paragraphs. Numbers are lined up on the right. */
  table?: { columns: string[]; rows: (string | number)[][] };
}

/** Every FlowDesk email: a greeting, a sentence or two, one button, and why it was sent. */
export function layout({ name, lines, quote, table, actions = [], button, about, why }: EmailContent & { name: string; button: { url: string; label: string }; about: string; why: string }) {
  const [first, ...rest] = lines;
  return html`
    <div style="font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1c2430; max-width: 560px; line-height: 1.5;">
      <p style="font-weight: 600; color: #1f5fbf; margin: 0 0 24px;">FlowDesk</p>
      <p>Hi ${name},</p>
      <p>${first}</p>
      ${rest.map((line) =>
        quote
          ? html`<blockquote style="margin: 0 0 16px; padding: 8px 16px; border-left: 3px solid #9db8e3; color: #4a5562; white-space: pre-wrap;">${line}</blockquote>`
          : html`<p>${line}</p>`,
      )}
      ${table
        ? html`<table style="border-collapse: collapse; font-size: 14px; margin: 0 0 16px;">
            <tr>
              ${table.columns.map((c) => html`<th style="text-align: left; padding: 6px 12px 6px 0; border-bottom: 2px solid #d5dbe3;">${c}</th>`)}
            </tr>
            ${table.rows.map(
              (row) =>
                html`<tr>
                  ${row.map((cell) => html`<td style="padding: 6px 12px 6px 0; border-bottom: 1px solid #e6eaef; vertical-align: top; ${typeof cell === 'number' ? 'text-align: right;' : ''}">${typeof cell === 'number' ? cell.toLocaleString('en-IN') : cell}</td>`)}
                </tr>`,
            )}
          </table>`
        : ''}
      ${actions.length
        ? html`<p style="margin: 24px 0;">
            ${actions.map(
              (a) =>
                html`<a
                    href="${a.url}"
                    style="display: inline-block; margin: 0 8px 8px 0; padding: 9px 20px; border: 1px solid ${a.quiet ? '#b3261e' : '#1f7a6d'}; border-radius: 6px; text-decoration: none; ${a.quiet ? 'color: #b3261e;' : 'background: #1f7a6d; color: #fff;'}"
                    >${a.label}</a
                  >`,
            )}
          </p>`
        : ''}
      <p style="margin: 24px 0;">
        <a href="${button.url}" style="background: #1f5fbf; color: #fff; padding: 10px 16px; border-radius: 6px; text-decoration: none;">${button.label}</a>
      </p>
      <p style="color: #6f7986; font-size: 13px;">${about}<br />${why}</p>
    </div>
  `;
}
