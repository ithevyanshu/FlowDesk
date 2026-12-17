import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, can, formatDate, isStaff, KB_STATUS_LABEL, type Category, type KbArticleSummary, type KbStatus, type User } from '../api'
import { ExportButton } from '../ExportButton'
import { useArticles } from '../useArticles'
import { usePaths } from '../paths'

/** Browse and search the knowledge base. */
export default function Knowledge({ user }: { user: User }) {
  const paths = usePaths()
  const staff = isStaff(user)
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const category = params.get('category') ?? ''
  const status = staff ? (params.get('status') ?? '') : ''
  const [categories, setCategories] = useState<Category[]>([])
  const articles = useArticles(q, { categoryId: category, status })

  useEffect(() => {
    api<Category[]>('/categories').then(setCategories)
  }, [])

  const setParam = (name: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(name, value)
    else next.delete(name)
    setParams(next, { replace: true })
  }

  return (
    <section className="kb">
      <div className="toolbar">
        <h1>Knowledge base</h1>
        {!paths.portal && isStaff(user) && <ExportButton table="knowledge" />}
        {!paths.portal && can(user, 'knowledge', 'create') && (
          <Link to="/kb/new" className="button">
            New article
          </Link>
        )}
      </div>

      <div className="filters">
        <input
          type="search"
          aria-label="Search articles"
          placeholder="Search, e.g. VPN, printer, password"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setParam('q', e.target.value.trim())
          }}
        />
        <select aria-label="Category" value={category} onChange={(e) => setParam('category', e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {staff && (
          <select aria-label="Status" value={status} onChange={(e) => setParam('status', e.target.value)}>
            <option value="">Published and drafts</option>
            {(Object.keys(KB_STATUS_LABEL) as KbStatus[]).map((s) => (
              <option key={s} value={s}>
                {KB_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        )}
      </div>

      {articles === null ? (
        <p className="muted">Loading…</p>
      ) : articles.length === 0 ? (
        <p className="muted">
          {q.trim() ? `No articles match “${q.trim()}”.` : 'No articles here yet.'}{' '}
          <Link to={paths.report}>Report an incident</Link> and the service desk will help.
        </p>
      ) : (
        <ArticleList articles={articles} showStatus={staff} />
      )}
    </section>
  )
}

export function ArticleList({ articles, showStatus = false }: { articles: KbArticleSummary[]; showStatus?: boolean }) {
  const paths = usePaths()
  return (
    <ul className="article-list">
      {articles.map((a) => (
        <li key={a.id}>
          <Link to={paths.article(a.slug)} className="article-row">
            <span className="article-title">
              {a.title}
              {showStatus && a.status !== 'published' && <span className={`kb-status ${a.status}`}>{KB_STATUS_LABEL[a.status]}</span>}
            </span>
            <span className="article-excerpt">{a.excerpt}</span>
            <span className="article-meta">
              {a.category?.name ?? 'General'}, updated {formatDate(a.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
