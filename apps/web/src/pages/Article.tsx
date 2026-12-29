import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, formatDate, KB_STATUS_LABEL, type KbArticle } from '../api'
import { CustomersTag } from '../CustomerVisibility'
import { Markdown } from '../Markdown'
import { usePaths } from '../paths'
import { ErrorLine, Loading } from '../RecordParts'
import { RecordHeader } from '../Record'

export default function Article() {
  const paths = usePaths()
  const { slug = '' } = useParams()
  // What was loaded, and for which slug: following a link to another article shows Loading, not the old one.
  const [loaded, setLoaded] = useState<{ slug: string; article?: KbArticle; error?: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    api<KbArticle>(`/kb/articles/${slug}`)
      .then((article) => !cancelled && setLoaded({ slug, article }))
      .catch(
        (e) =>
          !cancelled &&
          setLoaded({
            slug,
            error: e instanceof ApiError && e.status === 404 ? 'This article does not exist, or is no longer published.' : 'Could not load the article.',
          }),
      )
    return () => {
      cancelled = true
    }
  }, [slug])

  const current = loaded?.slug === slug ? loaded : null
  const article = current?.article
  const error = current?.error

  if (error)
    return (
      <section className="narrow">
        <p>
          <Link to={paths.kb}>Back to the knowledge base</Link>
        </p>
        <ErrorLine>{error}</ErrorLine>
      </section>
    )
  if (!article) return <Loading />

  const raise = new URLSearchParams(article.category ? { category: article.category.id } : {})
  return (
    <article className="narrow kb-article">
      <RecordHeader
        back={{ to: paths.kb, label: 'Knowledge base' }}
        title={article.title}
        actions={
          !paths.portal &&
          article.canEdit && (
            <Link to={`/kb/${article.slug}/edit`} className="button secondary">
              Edit
            </Link>
          )
        }
      />
      <p className="article-meta">
        {article.status !== 'published' && <span className={`kb-status ${article.status}`}>{KB_STATUS_LABEL[article.status]}</span>}
        {!paths.portal && <CustomersTag value={article.visibility} />}
        {article.category ? `${article.category.name}, updated` : paths.portal ? 'Updated' : 'General, updated'} {formatDate(article.updatedAt)}
        {!paths.portal && article.problem && (
          <>
            , from problem <Link to={`/problems/${article.problem.number}`}>{article.problem.number}</Link>
          </>
        )}
      </p>
      <Markdown source={article.body} />
      <aside className="kb-next">
        <p>Didn’t solve it?</p>
        <Link to={`${paths.report}?${raise}`} className="button">
          Raise a ticket
        </Link>
      </aside>
    </article>
  )
}
