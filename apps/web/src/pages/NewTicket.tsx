import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import {
  api,
  ApiError,
  isStaff,
  PRIORITY_LABEL,
  type CatalogField,
  type CatalogItem,
  type Category,
  type Priority,
  type Ticket,
  type User,
} from '../api'

type Kind = 'incident' | 'request'

export default function NewTicket({ user }: { user: User }) {
  const navigate = useNavigate()
  const [kind, setKind] = useState<Kind>('incident')
  const [categories, setCategories] = useState<Category[]>([])
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [people, setPeople] = useState<User[]>([])
  const [itemId, setItemId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const item = catalog.find((i) => i.id === itemId)

  useEffect(() => {
    api<Category[]>('/categories').then(setCategories)
    api<CatalogItem[]>('/catalog-items').then(setCatalog)
    if (isStaff(user)) api<(User & { active: boolean })[]>('/users').then((u) => setPeople(u.filter((p) => p.active)))
  }, [user])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim() || undefined
    const body: Record<string, unknown> = {
      type: kind === 'incident' ? 'incident' : 'service_request',
      title: text('title') ?? item?.name,
      description: text('description'),
      priority: text('priority'),
      requesterId: text('requesterId'),
    }
    if (kind === 'incident') {
      body.categoryId = text('categoryId')
    } else if (item) {
      body.catalogItemId = item.id
      body.formData = Object.fromEntries(
        item.formFields.map((f) => [f.key, f.type === 'checkbox' ? form.has(`field.${f.key}`) : text(`field.${f.key}`)]),
      )
    }
    setBusy(true)
    setError('')
    try {
      const ticket = await api<Ticket>('/tickets', { body })
      navigate(`/tickets/${ticket.number}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the ticket.')
      setBusy(false)
    }
  }

  return (
    <section className="narrow">
      <h1>New ticket</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={kind === 'incident'} className={kind === 'incident' ? 'tab active' : 'tab'} onClick={() => setKind('incident')}>
          Report a problem
        </button>
        <button role="tab" aria-selected={kind === 'request'} className={kind === 'request' ? 'tab active' : 'tab'} onClick={() => setKind('request')}>
          Request something
        </button>
      </div>

      <form className="form" onSubmit={submit} key={kind}>
        {isStaff(user) && (
          <label>
            Requester
            <select name="requesterId" defaultValue="">
              <option value="">Me ({user.name})</option>
              {people
                .filter((p) => p.id !== user.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.email})
                  </option>
                ))}
            </select>
          </label>
        )}

        {kind === 'request' && (
          <label>
            What do you need?
            <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="" disabled>
                Choose a catalog item
              </option>
              {catalog.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
            {item?.description && <small>{item.description}</small>}
            {item?.requiresApproval && <small>This request needs approval before it is fulfilled.</small>}
          </label>
        )}

        {(kind === 'incident' || item) && (
          <>
            <label>
              {kind === 'incident' ? 'Summary' : 'Title'}
              <input
                name="title"
                required={kind === 'incident'}
                minLength={3}
                maxLength={200}
                placeholder={kind === 'incident' ? 'Outlook keeps crashing on start' : item?.name}
              />
            </label>

            {kind === 'incident' && (
              <label>
                Category
                <select name="categoryId" defaultValue="">
                  <option value="">Not sure</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {item?.formFields.map((f) => <Field key={`${item.id}.${f.key}`} field={f} />)}

            <label>
              {kind === 'incident' ? 'What happened?' : 'Anything else we should know?'}
              <textarea name="description" rows={5} maxLength={20000} />
            </label>

            <label>
              Priority
              <select name="priority" defaultValue={item?.defaultPriority ?? 'P3'}>
                {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>

            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="actions">
              <button type="submit" disabled={busy}>
                {busy ? 'Sending…' : kind === 'incident' ? 'Raise ticket' : 'Send request'}
              </button>
            </div>
          </>
        )}
      </form>
    </section>
  )
}

function Field({ field }: { field: CatalogField }) {
  const name = `field.${field.key}`
  if (field.type === 'checkbox') {
    return (
      <label className="check">
        <input type="checkbox" name={name} /> {field.label}
      </label>
    )
  }
  return (
    <label>
      {field.label}
      {field.type === 'textarea' ? (
        <textarea name={name} rows={3} required={field.required} />
      ) : field.type === 'select' ? (
        <select name={name} required={field.required} defaultValue="">
          <option value="" disabled>
            Choose…
          </option>
          {field.options?.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : (
        <input name={name} type={field.type} required={field.required} />
      )}
    </label>
  )
}
