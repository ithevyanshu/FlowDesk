import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { customColumns, readCustom, useFields } from '../fields'
import { CustomersTag, CustomersToo, readVisibility } from '../CustomerVisibility'
import { CustomInputs } from '../FieldInputs'
import { fromDraftFields, QuestionsEditor, toDraftFields, type DraftField } from '../QuestionsEditor'
import {
  api,
  ApiError,
  PRIORITY_LABEL,
  type CatalogItemAdmin,
  type Category,
  type User,
  type Group,
  type Priority,
  type Role,
} from '../api'

type Person = { id: string; name: string; active: boolean; roles: Role[] }

interface Draft {
  id?: string
  name: string
  description: string
  categoryId: string
  fulfilmentGroupId: string
  defaultPriority: Priority
  requiresApproval: boolean
  approverIds: string[]
  /** Existing keys never change: answers are stored by key. */
  formFields: DraftField[]
  active: boolean
}

const BLANK: Draft = {
  name: '',
  description: '',
  categoryId: '',
  fulfilmentGroupId: '',
  defaultPriority: 'P3',
  requiresApproval: false,
  approverIds: [],
  formFields: [],
  active: true,
}

const toDraft = (item: CatalogItemAdmin): Draft => ({
  id: item.id,
  name: item.name,
  description: item.description ?? '',
  categoryId: item.categoryId ?? '',
  fulfilmentGroupId: item.fulfilmentGroupId ?? '',
  defaultPriority: item.defaultPriority,
  requiresApproval: item.requiresApproval,
  approverIds: item.approvers.map((a) => a.id),
  formFields: toDraftFields(item.formFields),
  active: item.active,
})

/** Admin: what people can request, the form they fill in, and who approves it. */
/** The catalog list (/catalog) and one item's form (/catalog/new, /catalog/:id): separate pages. */
export default function Catalog({ me }: { me: User }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [items, setItems] = useState<CatalogItemAdmin[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [people, setPeople] = useState<Person[]>([])
  // The form follows the address: /catalog/new is a blank item, /catalog/:id that item.
  // Edits are kept against the address they were made on, so moving away starts afresh.
  const formKey = `${id ?? ''}|${items ? 'loaded' : ''}`
  const initial = (): Draft | null => {
    if (!id) return null
    if (id === 'new') return { ...BLANK }
    const item = items?.find((i) => i.id === id)
    return item ? toDraft(item) : null
  }
  const [edited, setEdited] = useState<{ key: string; draft: Draft | null } | null>(null)
  const draft = edited?.key === formKey ? edited.draft : initial()
  const setDraft = (next: Draft | null | ((d: Draft | null) => Draft | null)) =>
    setEdited((prev) => {
      const current = prev?.key === formKey ? prev.draft : initial()
      return { key: formKey, draft: typeof next === 'function' ? next(current) : next }
    })
  const missing = !!id && id !== 'new' && !!items && !items.some((i) => i.id === id)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const rules = useFields('catalog')

  useEffect(() => {
    Promise.all([
      api<CatalogItemAdmin[]>('/catalog-items?all=true'),
      api<Category[]>('/categories?all=true'),
      api<Group[]>('/groups'),
      api<Person[]>('/users'),
    ])
      .then(([i, c, g, u]) => {
        setItems(i)
        setCategories(c)
        setGroups(g)
        setPeople(u)
      })
      .catch(() => setError('Could not load the catalog'))
  }, [version])
  const close = () => {
    setError('')
    navigate('/catalog')
  }

  const approvers = people.filter((p) => p.active && p.roles.includes('approver'))
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? 'Unknown'
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  function move<T>(list: T[], from: number, to: number) {
    const next = [...list]
    const [x] = next.splice(from, 1)
    next.splice(to, 0, x)
    return next
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return
    const custom = readCustom(new FormData(event.currentTarget), rules.custom)
    if (draft.requiresApproval && !draft.approverIds.length) return setError('Pick at least one approver, or turn approval off')
    setBusy(true)
    setError('')
    const body = {
      name: draft.name,
      // A hidden field has no input: leave it out rather than clear it.
      ...(rules.show('description') && { description: draft.description || null }),
      ...(rules.show('category') && { categoryId: draft.categoryId || null }),
      ...(rules.show('group') && { fulfilmentGroupId: draft.fulfilmentGroupId || null }),
      custom,
      defaultPriority: draft.defaultPriority,
      requiresApproval: draft.requiresApproval,
      approverIds: draft.requiresApproval ? draft.approverIds : [],
      formFields: fromDraftFields(draft.formFields),
      active: draft.active,
      ...readVisibility(event.currentTarget),
    }
    try {
      await api(draft.id ? `/catalog-items/${draft.id}` : '/catalog-items', { method: draft.id ? 'PATCH' : 'POST', body })
      setVersion((v) => v + 1)
      close()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the item')
    } finally {
      setBusy(false)
    }
  }

  const columns: Column<CatalogItemAdmin>[] = [
    {
      key: 'name',
      label: 'Item',
      render: (item) => (
        <>
          <Link to={`/catalog/${item.id}`}>{item.name}</Link>
          <span className="meta">
            <span>{categories.find((c) => c.id === item.categoryId)?.name ?? 'No category'}</span>
            <span>{item.formFields.length === 1 ? '1 question' : `${item.formFields.length} questions`}</span>
            {!item.active && <span>Hidden</span>}
            <CustomersTag value={item.visibility} />
          </span>
        </>
      ),
    },
    { key: 'category', label: 'Category', render: (item) => categories.find((c) => c.id === item.categoryId)?.name ?? <span className="muted">None</span>, default: false },
    { key: 'group', label: 'Fulfilled by', render: (item) => groups.find((g) => g.id === item.fulfilmentGroupId)?.name ?? <span className="muted">Category’s group</span> },
    {
      key: 'approval',
      label: 'Approval',
      render: (item) =>
        !item.requiresApproval ? (
          <span className="muted">None</span>
        ) : !item.approvers.some((a) => a.active) ? (
          <span className="warn">No approver: approved automatically</span>
        ) : (
          item.approvers.map((a) => a.name).join(', then ')
        ),
    },
    { key: 'questions', label: 'Questions', render: (item) => item.formFields.length, className: 'num', default: false },
    { key: 'status', label: 'Status', render: (item) => (item.active ? 'Shown' : <span className="muted">Hidden</span>), default: false },
    ...customColumns<CatalogItemAdmin>(rules.info),
  ]

  return (
    <section className="catalog-admin">
      {draft ? (
        <RecordHeader
          back={{ to: '/catalog', label: 'Service catalog' }}
          title={draft.id ? draft.name || 'Catalog item' : 'New catalog item'}
          related={[
            ...(draft.id ? [{ to: `/requests?${new URLSearchParams({ q: draft.name })}`, label: 'Requests for this item' }] : []),
            { to: '/categories', label: 'Categories' },
            { to: '/groups', label: 'Groups' },
          ]}
        />
      ) : (
        <RecordHeader
          title="Service catalog"
          meta="What people can request from the portal, who fulfils it and who approves it."
          actions={
            <>
              <ExportButton table="catalog" />
              <Link className="button" to="/catalog/new">
                New item
              </Link>
            </>
          }
          related={[
            { to: '/requests', label: 'Service requests' },
            { to: '/categories', label: 'Categories' },
            { to: '/groups', label: 'Groups' },
          ]}
        />
      )}
      {error && !draft && <p className="error">{error}</p>}
      {missing && <p className="error">No such catalog item.</p>}

      {draft ? (
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input required minLength={2} maxLength={100} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          {rules.show('description') && (
            <label>
              Description
              <textarea rows={2} maxLength={1000} value={draft.description} required={rules.required('description')} onChange={(e) => set({ description: e.target.value })} />
            </label>
          )}
          <div className="row3">
            <label hidden={!rules.show('category')}>
              Category
              <select value={draft.categoryId} required={rules.required('category') && rules.show('category')} onChange={(e) => set({ categoryId: e.target.value })}>
                <option value="">None</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label hidden={!rules.show('group')}>
              Fulfilled by
              <select value={draft.fulfilmentGroupId} required={rules.required('group') && rules.show('group')} onChange={(e) => set({ fulfilmentGroupId: e.target.value })}>
                <option value="">The category’s group</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Default priority
              <select value={draft.defaultPriority} onChange={(e) => set({ defaultPriority: e.target.value as Priority })}>
                {Object.entries(PRIORITY_LABEL).map(([p, label]) => (
                  <option key={p} value={p}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset>
            <legend>Approval</legend>
            <label className="check">
              <input type="checkbox" checked={draft.requiresApproval} onChange={(e) => set({ requiresApproval: e.target.checked })} />
              Requests need approval before they are fulfilled
            </label>
            {draft.requiresApproval && (
              <>
                <p className="hint">Approvers decide in this order. Every one must approve; one rejection ends the request.</p>
                {draft.approverIds.length > 0 && (
                  <ol className="chain-edit">
                    {draft.approverIds.map((id, i) => (
                      <li key={id}>
                        <span>{name(id)}</span>
                        <button type="button" className="link" disabled={i === 0} onClick={() => set({ approverIds: move(draft.approverIds, i, i - 1) })}>
                          Move up
                        </button>
                        <button
                          type="button"
                          className="link"
                          disabled={i === draft.approverIds.length - 1}
                          onClick={() => set({ approverIds: move(draft.approverIds, i, i + 1) })}
                        >
                          Move down
                        </button>
                        <button type="button" className="link" onClick={() => set({ approverIds: draft.approverIds.filter((x) => x !== id) })}>
                          Remove
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                {draft.approverIds.length < 5 && (
                  <select
                    aria-label="Add an approver"
                    value=""
                    onChange={(e) => e.target.value && set({ approverIds: [...draft.approverIds, e.target.value] })}
                  >
                    <option value="">{approvers.length ? 'Add an approver…' : 'No users have the Approver role yet'}</option>
                    {approvers
                      .filter((p) => !draft.approverIds.includes(p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                )}
              </>
            )}
          </fieldset>

          <CustomInputs key={draft.id ?? 'new'} fields={rules.custom} values={items?.find((i) => i.id === draft.id)?.custom} required={rules.required} />

          <fieldset>
            <legend>Questions on the request form</legend>
            <QuestionsEditor
              fields={draft.formFields}
              onChange={(formFields) => set({ formFields })}
              empty="No questions: requesters only give a title and description."
            />
          </fieldset>

          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
            Shown in the catalog
          </label>
          <CustomersToo key={`customers:${draft.id ?? 'new'}`} value={items?.find((i) => i.id === draft.id)?.visibility} hint="They see its name, description and questions, and can ask for it." />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="secondary"
              onClick={close}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : draft.id ? 'Save changes' : 'Add to catalog'}
            </button>
          </div>
        </form>
      ) : id ? (
        !missing && <p className="muted">Loading…</p>
      ) : (
        <ListTable list="catalog" columns={columns} rows={items ?? []} rowKey={(i) => i.id} me={me} rowClassName={(i) => (i.active ? undefined : 'inactive')} />
      )}
    </section>
  )
}
