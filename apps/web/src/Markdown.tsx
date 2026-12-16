import type { ReactNode } from 'react'

/**
 * Renders the Markdown subset articles use (headings, lists, quotes,
 * paragraphs, **bold**, `code` and links) as React elements. No HTML is
 * passed through, and links are kept only for http(s), mailto and in-app paths.
 */
export function Markdown({ source }: { source: string }) {
  return <div className="prose">{blocks(source)}</div>
}

function blocks(source: string) {
  const out: ReactNode[] = []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      // An article's title is its h1, so its headings start at h2.
      const level = Math.min(heading[1].length + 1, 4)
      const Tag = `h${level}` as 'h2' | 'h3' | 'h4'
      out.push(<Tag key={i}>{inline(heading[2])}</Tag>)
      i++
      continue
    }
    const list = /^\s*([-*]|\d+\.)\s+/.exec(line)
    if (list) {
      const ordered = /\d/.test(list[1])
      const items: string[] = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))
        i++
      }
      const Tag = ordered ? 'ol' : 'ul'
      out.push(
        <Tag key={i}>
          {items.map((item, n) => (
            <li key={n}>{inline(item)}</li>
          ))}
        </Tag>,
      )
      continue
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''))
      out.push(<blockquote key={i}>{inline(quote.join(' '))}</blockquote>)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\s*([-*]|\d+\.)\s|>)/.test(lines[i])) para.push(lines[i++])
    out.push(<p key={i}>{inline(para.join(' '))}</p>)
  }
  return out
}

const SAFE_LINK = /^(https?:\/\/|mailto:|\/(?!\/))/i

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g
  let last = 0
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const key = m.index
    if (m[1] !== undefined) out.push(<strong key={key}>{m[1]}</strong>)
    else if (m[2] !== undefined) out.push(<code key={key}>{m[2]}</code>)
    else if (SAFE_LINK.test(m[4])) {
      const external = /^https?:/i.test(m[4])
      out.push(
        <a key={key} href={m[4]} {...(external && { target: '_blank', rel: 'noreferrer' })}>
          {m[3]}
        </a>,
      )
    } else out.push(m[3])
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
