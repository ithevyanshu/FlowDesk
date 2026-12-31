import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  api,
  ApiError,
  can,
  formatSize,
  isCustomer,
  isStaff,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  PRIORITY_LABEL,
  type CatalogField,
  type CatalogItem,
  type Category,
  type Priority,
  type Ticket,
  type User,
} from '../api'
import { ServiceNotices } from '../ServiceNotices'
import { useArticles } from '../useArticles'
import { usePaths } from '../paths'
import { RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import { CustomerFields, readCustomer } from '../CustomerInputs'
import { ErrorLine } from '../RecordParts'

type Kind = 'incident' | 'request'

/** One form per type: /incidents/new reports a problem, /requests/new asks for a catalog item. */
export default function NewTicket({ user, kind }: { user: User; kind: Kind }) {
  const navigate = useNavigate()
  const paths = usePaths()
  // The portal and articles link here with ?item=, ?type=request, ?category= and ?title=.
  const [params] = useSearchParams()
  // Requesters raise tickets from the portal; it is where they go back to.
  const portal = !isStaff(user)
  // How urgent it is and whose queue it goes to are the desk's to say, so customers aren't asked.
  const outside = isCustomer(user)
  const [title, setTitle] = useState(params.get('title') ?? '')
  const [categories, setCategories] = useState<Category[]>([])
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [people, setPeople] = useState<User[]>([])
  const [itemId, setItemId] = useState(params.get('item') ?? '')
  // A company's page links here with ?company=.
  const customers = isStaff(user) && can(user, 'companies', 'read')
  const companyRef = customers ? params.get('company') : null
  const [company, setCompany] = useState<{ id: string; number: string; name: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const item = catalog.find((i) => i.id === itemId)
  // A new ticket's field rules: the admins' settings for this table, in the New state.
  const rules = useFields(kind === 'incident' ? 'incidents' : 'requests', 'new')
  // While a problem is described, articles that might already answer it.
  const describing = kind === 'incident' && title.trim().length >= 4
  const suggestions = useArticles(title, { limit: '3' }, { delay: 400, enabled: describing })

  useEffect(() => {
    if (!isCustomer(user)) api<Category[]>('/categories').then(setCategories)
    api<CatalogItem[]>('/catalog-items').then(setCatalog)
    if (isStaff(user)) api<(User & { active: boolean })[]>('/users').then((u) => setPeople(u.filter((p) => p.active)))
  }, [user])

  useEffect(() => {
    if (companyRef)
      api<{ id: string; number: string; name: string }>(`/companies/${encodeURIComponent(companyRef)}`)
        .then(setCompany)
        .catch(() => {})
  }, [companyRef])

  const [raised, setRaised] = useState<{ number: string; problem: string } | null>(null)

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
      ...(!outside && { custom: readCustom(form, rules.custom) }),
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
      // Left empty, the API works the customer out from the requester.
      const { company: number, contactId } = await readCustomer(form)
      if (number) Object.assign(body, { company: number, contactId })
      const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0)
      const big = files.find((f) => f.size > MAX_ATTACHMENT_BYTES)
      if (big) throw new ApiError(400, `${big.name} is over ${formatSize(MAX_ATTACHMENT_BYTES)}.`)
      if (files.length > MAX_ATTACHMENTS) throw new ApiError(400, `Attach up to ${MAX_ATTACHMENTS} files.`)
      const ticket = await api<Ticket>('/tickets', { body })
      if (files.length) {
        const upload = new FormData()
        upload.set('body', '')
        upload.set('internal', 'false')
        files.forEach((f) => upload.append('files', f))
        try {
          await api(`/tickets/${ticket.number}/comments`, { body: upload })
        } catch (e) {
          // The ticket is there: sending the form again would raise a second one.
          return setRaised({ number: ticket.number, problem: e instanceof ApiError && e.status !== 415 ? e.message : 'Attach images, PDFs, text, CSV or Office files.' })
        }
      }
      navigate(paths.ticket(ticket.number))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the ticket.')
      setBusy(false)
    }
  }

  if (raised)
    return (
      <section className="narrow">
        <RecordHeader title={`${raised.number} is raised`} />
        <p role="alert" className="error">
          Your files weren’t attached. {raised.problem}
        </p>
        <div className="actions">
          <Link className="button" to={paths.ticket(raised.number)}>
            Open {raised.number} to add them
          </Link>
        </div>
      </section>
    )

  return (
    <section className="narrow">
      <RecordHeader
        back={portal ? { to: '/', label: 'Home' } : kind === 'incident' ? { to: '/incidents', label: 'Incidents' } : { to: '/requests', label: 'Service requests' }}
        title={kind === 'incident' ? 'Report an incident' : 'Request something'}
        meta={kind === 'incident' ? 'Something is broken or not working as it should.' : 'Equipment, software or access, from the service catalog.'}
        related={[
          kind === 'incident' ? { to: '/requests/new', label: 'Need something new instead? Request it' } : { to: '/incidents/new', label: 'Something broken? Report an incident' },
          { to: '/kb', label: 'Knowledge base' },
        ]}
      />

      {kind === 'incident' && <ServiceNotices />}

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
        {customers && <CustomerFields key={company?.id} me={user} company={company} hint="Leave it empty to use the requester’s own company, if they have one here." />}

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
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required={kind === 'incident'}
                minLength={3}
                maxLength={200}
                placeholder={kind === 'incident' ? 'Outlook keeps crashing on start' : item?.name}
              />
            </label>

            {describing && suggestions && suggestions.length > 0 && (
              <div className="suggestions" aria-live="polite">
                <p>These articles might already have the answer:</p>
                <ul>
                  {suggestions.map((a) => (
                    <li key={a.id}>
                      <Link to={paths.article(a.slug)} target="_blank" rel="noreferrer">
                        {a.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {kind === 'incident' && !outside && rules.show('category') && (
              <label>
                Category
                {/* Keyed on the options: a default set before they load would select the first one. */}
                <select name="categoryId" key={categories.length} defaultValue={params.get('category') ?? ''} required={rules.required('category')}>
                  <option value="">{rules.required('category') ? 'Choose a category' : 'Not sure'}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {item?.formFields.map((f) => <Field key={`${item.id}.${f.key}`} field={f} />)}

            {rules.show('description') && (
              <label>
                {kind === 'incident' ? 'What happened?' : 'Anything else we should know?'}
                <textarea name="description" rows={5} maxLength={20000} required={rules.required('description')} />
              </label>
            )}

            <CustomInputs fields={rules.custom} required={rules.required} />

            {!outside && <label>
              Priority
              <select name="priority" defaultValue={item?.defaultPriority ?? 'P3'}>
                {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>}

            <label>
              Files
              <input type="file" name="files" multiple />
              <small>
                A screenshot helps. Up to {MAX_ATTACHMENTS} files, {formatSize(MAX_ATTACHMENT_BYTES)} each.
              </small>
            </label>

            <ErrorLine>{error}</ErrorLine>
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
        <textarea name={name} rows={3} maxLength={5000} required={field.required} />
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
        <input name={name} type={field.type} maxLength={field.type === 'text' ? 5000 : undefined} required={field.required} />
      )}
    </label>
  )
}
