import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, KB_STATUS_LABEL, type Category, type KbArticle, type KbStatus } from '../api'
import { Markdown } from '../Markdown'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import { CustomersToo, readVisibility } from '../CustomerVisibility'
import { ErrorLine, Loading } from '../RecordParts'
import { RecordHeader } from '../Record'

/** Writes a new article (/kb/new) or edits one (/kb/:slug/edit). Staff only. */
export default function ArticleEditor() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [categories, setCategories] = useState<Category[]>([])
  const [article, setArticle] = useState<KbArticle | null>(null)
  const [body, setBody] = useState('')
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // The status picked on the form: field rules can differ for drafts and published articles.
  const [status, setStatus] = useState<KbStatus | null>(null)
  const rules = useFields('knowledge', status ?? article?.status ?? 'draft')

  useEffect(() => {
    api<Category[]>('/categories').then(setCategories)
    if (slug)
      api<KbArticle>(`/kb/articles/${slug}`).then((a) => {
        setArticle(a)
        setBody(a.body)
      })
  }, [slug])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload = {
      title: String(form.get('title')).trim(),
      body: body.trim(),
      ...(rules.show('category') && { categoryId: String(form.get('categoryId')) || null }),
      status: String(form.get('status')) as KbStatus,
      ...readVisibility(event.currentTarget),
      custom: readCustom(form, rules.custom),
    }
    setBusy(true)
    setError('')
    try {
      const saved = await api<KbArticle>(slug ? `/kb/articles/${slug}` : '/kb/articles', { method: slug ? 'PATCH' : 'POST', body: payload })
      navigate(`/kb/${saved.slug}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the article.')
      setBusy(false)
    }
  }

  if (slug && !article) return <Loading />
  return (
    <section className="narrow">
      <RecordHeader back={slug ? { to: `/kb/${slug}`, label: article?.title ?? 'Article' } : { to: '/kb', label: 'Knowledge base' }} title={slug ? 'Edit article' : 'New article'} />
      {/* Keyed on the categories: a default set before the options load would select the first one. */}
      <form className="form" onSubmit={submit} key={categories.length}>
        <label>
          Title
          <input name="title" required minLength={5} maxLength={150} defaultValue={article?.title} placeholder="Printer shows offline" />
        </label>
        <label hidden={!rules.show('category')}>
          Category
          <select name="categoryId" defaultValue={article?.category?.id ?? ''} required={rules.required('category') && rules.show('category')}>
            <option value="">{rules.required('category') ? 'Choose a category' : 'General'}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="editor">
          <div className="tabs" role="tablist" aria-label="Article text">
            <button type="button" role="tab" aria-selected={!preview} className={preview ? 'tab' : 'tab active'} onClick={() => setPreview(false)}>
              Write
            </button>
            <button type="button" role="tab" aria-selected={preview} className={preview ? 'tab active' : 'tab'} onClick={() => setPreview(true)}>
              Preview
            </button>
          </div>
          {preview ? (
            <div className="editor-preview">{body.trim() ? <Markdown source={body} /> : <p className="muted">Nothing to preview yet.</p>}</div>
          ) : (
            <label>
              <span className="sr-only">Article text</span>
              <textarea rows={18} required minLength={20} maxLength={50000} value={body} onChange={(e) => setBody(e.target.value)} />
              <small>
                Use <code>## Heading</code>, <code>- item</code> or <code>1. step</code>, <code>**bold**</code>, <code>`code`</code> and{' '}
                <code>[link text](https://…)</code>. Leave a blank line between paragraphs.
              </small>
            </label>
          )}
        </div>
        <label>
          Status
          <select name="status" defaultValue={article?.status ?? 'draft'} onChange={(e) => setStatus(e.target.value as KbStatus)}>
            {(Object.keys(KB_STATUS_LABEL) as KbStatus[]).map((s) => (
              <option key={s} value={s}>
                {s === 'draft' ? 'Draft: only the desk sees it' : s === 'published' ? 'Published: everyone here sees it' : 'Archived: hidden from search'}
              </option>
            ))}
          </select>
        </label>
        <CustomersToo value={article?.visibility} hint="Once it’s published, in their portal. Leave it off for anything about how you work." />
        <CustomInputs fields={rules.custom} values={article?.custom} required={rules.required} />
        <ErrorLine>{error}</ErrorLine>
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save article'}
          </button>
        </div>
      </form>
    </section>
  )
}
