import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, formatDate, type Group, type User } from '../api'
import { LevelInputs, PlanInputs, ServicesInput, WindowInputs } from '../ChangeInputs'
import { changeLinks, fromLocalInput, LEVEL_LABEL, readServices, type Blackout, type ChangeSetup as Setup, type ChangeTemplate } from '../changes'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, useRun } from '../RecordParts'

/** Who approves changes, the templates standard changes follow, and the blackout windows. Admins change them. */
export default function ChangeSetup({ me }: { me: User }) {
  const admin = me.roles.includes('admin')
  const [setup, setSetup] = useState<Setup | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')
  const [template, setTemplate] = useState<ChangeTemplate | 'new' | null>(null)
  const [blackout, setBlackout] = useState<Blackout | 'new' | null>(null)
  const { busy, error: removeError, run } = useRun(() => {}, 'Could not remove it. Try again.')
  const load = useCallback(
    () =>
      api<Setup>('/change-setup')
        .then(setSetup)
        .catch(() => setError('Could not load the change setup')),
    [],
  )
  useEffect(() => {
    void load()
    api<Group[]>('/groups').then(setGroups).catch(() => setGroups([]))
  }, [load])

  if (error) return <p className="error">{error}</p>
  if (!setup) return <p className="muted">Loading…</p>
  const groupName = (id: string | null) => groups.find((g) => g.id === id)?.name

  return (
    <section className="change-setup">
      <RecordHeader title="Change setup" meta="Who approves changes, templates for routine work, and times when nothing should change." related={changeLinks(me).slice(0, 2)} />

      <section aria-labelledby="boards-title">
        <h2 id="boards-title">Approval boards</h2>
        {admin ? (
          <Boards key={JSON.stringify(setup.settings)} setup={setup} groups={groups} onSaved={load} />
        ) : (
          <p className="muted">
            Normal changes: {groupName(setup.settings.boardGroupId) ?? 'nobody has to approve them'}. Emergency changes:{' '}
            {groupName(setup.settings.emergencyGroupId ?? setup.settings.boardGroupId) ?? 'nobody has to approve them'}.
          </p>
        )}
      </section>

      <section className="related-list" aria-labelledby="templates-title">
        <div className="related-list-head">
          <h2 id="templates-title">Templates for standard changes</h2>
          {admin && !template && (
            <button type="button" className="secondary small" onClick={() => setTemplate('new')}>
              New template
            </button>
          )}
        </div>
        {template ? (
          <TemplateForm
            key={template === 'new' ? 'new' : template.id}
            template={template === 'new' ? null : template}
            setup={setup}
            groups={groups}
            onDone={() => (setTemplate(null), void load())}
            onCancel={() => setTemplate(null)}
          />
        ) : setup.templates.length ? (
          <ul className="setup-list">
            {setup.templates.map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <p className="muted small">
                    {t.approved ? 'Approved' : 'Not approved, so it can’t be used yet'}. {LEVEL_LABEL[t.risk]} risk{t.groupName ? `, ${t.groupName}` : ''}
                    {t.services.length ? `, ${t.services.join(', ')}` : ''}.
                  </p>
                </div>
                {admin && (
                  <button type="button" className="link" onClick={() => setTemplate(t)} aria-label={`Edit ${t.name}`}>
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">None yet. A standard change follows an approved template and needs no further approval.</p>
        )}
      </section>

      <section className="related-list" aria-labelledby="blackouts-title">
        <div className="related-list-head">
          <h2 id="blackouts-title">Blackout windows</h2>
          {admin && !blackout && (
            <button type="button" className="secondary small" onClick={() => setBlackout('new')}>
              New blackout
            </button>
          )}
        </div>
        <ErrorLine>{removeError}</ErrorLine>
        {blackout ? (
          <BlackoutForm
            key={blackout === 'new' ? 'new' : blackout.id}
            blackout={blackout === 'new' ? null : blackout}
            onDone={() => (setBlackout(null), void load())}
            onCancel={() => setBlackout(null)}
          />
        ) : setup.blackouts.length ? (
          <ul className="setup-list">
            {setup.blackouts.map((b) => (
              <li key={b.id}>
                <div>
                  <strong>{b.name}</strong>
                  <p className="muted small">
                    {formatDate(b.startsAt)} to {formatDate(b.endsAt)}.{b.reason && ` ${b.reason}`}
                  </p>
                </div>
                {admin && (
                  <span>
                    <button type="button" className="link" onClick={() => setBlackout(b)} aria-label={`Edit ${b.name}`}>
                      Edit
                    </button>
                    <button type="button" className="link" disabled={busy} onClick={() => void run(() => api(`/change-setup/blackouts/${b.id}`, { method: 'DELETE' }).then(load))} aria-label={`Remove ${b.name}`}>
                      Remove
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">None. Scheduling a change inside a blackout needs an override reason.</p>
        )}
      </section>
    </section>
  )
}

function Boards({ setup, groups, onSaved }: { setup: Setup; groups: Group[]; onSaved: () => Promise<void> }) {
  const s = setup.settings
  const [notice, setNotice] = useState('')
  const { busy, error, run } = useRun(() => setNotice('Saved'))
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const id = (k: string) => String(form.get(k) ?? '') || null
    const needed = (k: string) => (form.get(k) ? Number(form.get(k)) : null)
    setNotice('')
    void run(() =>
      api('/change-setup/settings', {
        method: 'PATCH',
        body: { boardGroupId: id('boardGroupId'), boardApprovals: needed('boardApprovals'), emergencyGroupId: id('emergencyGroupId'), emergencyApprovals: needed('emergencyApprovals') },
      }).then(onSaved),
    )
  }
  const board = (label: string, name: string, value: string | null, none: string) => (
    <label>
      {label}
      <select name={name} defaultValue={groups.some((g) => g.id === value) ? value! : ''} key={groups.length}>
        <option value="">{none}</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    </label>
  )
  const count = (label: string, name: string, value: number | null) => (
    <label>
      {label}
      <input type="number" name={name} min={1} max={50} defaultValue={value ?? ''} placeholder="Everyone" />
    </label>
  )
  return (
    <form className="form" onSubmit={save}>
      <div className="form-row">
        {board('Change Advisory Board', 'boardGroupId', s.boardGroupId, 'Nobody: approve automatically')}
        {count('Approvals a normal change needs', 'boardApprovals', s.boardApprovals)}
      </div>
      <div className="form-row">
        {board('Emergency board', 'emergencyGroupId', s.emergencyGroupId, 'Same as the Change Advisory Board')}
        {count('Approvals an emergency change needs', 'emergencyApprovals', s.emergencyApprovals)}
      </div>
      <p className="muted small">A board is a group: its active members decide, except whoever raised the change. Leave the number empty to need everyone.</p>
      <Notice error={error} notice={notice} />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save boards'}
        </button>
      </div>
    </form>
  )
}

function TemplateForm({ template, setup, groups, onDone, onCancel }: { template: ChangeTemplate | null; setup: Setup; groups: Group[]; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const body = {
      name: text('name'),
      description: text('description'),
      risk: text('risk'),
      impact: text('impact'),
      services: readServices(form.get('services')),
      implementationPlan: text('implementationPlan'),
      backoutPlan: text('backoutPlan'),
      testPlan: text('testPlan'),
      assignedGroupId: text('assignedGroupId') || null,
      approved: form.get('approved') === 'on',
    }
    void run(() => api(`/change-setup/templates${template ? `/${template.id}` : ''}`, { method: template ? 'PUT' : 'POST', body }))
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Name
        <input name="name" required maxLength={120} defaultValue={template?.name} placeholder="Restart a web server" autoFocus />
      </label>
      <label>
        Description
        <textarea name="description" rows={2} maxLength={20000} defaultValue={template?.description} />
      </label>
      <ServicesInput value={template?.services} known={setup.services} />
      <div className="form-row">
        <LevelInputs risk={template?.risk} impact={template?.impact} />
      </div>
      <PlanInputs values={template ?? {}} required={(k) => k !== 'test_plan'} />
      <label>
        Assignment group
        <select name="assignedGroupId" defaultValue={template?.assignedGroupId ?? ''}>
          <option value="">Choose on each change</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" name="approved" defaultChecked={template?.approved} /> Approved: changes may follow it without asking a board
      </label>
      <Notice error={error} />
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save template'}
        </button>
      </div>
    </form>
  )
}

function BlackoutForm({ blackout, onDone, onCancel }: { blackout: Blackout | null; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const body = { name: text('name'), reason: text('reason'), startsAt: fromLocalInput(form.get('startsAt')), endsAt: fromLocalInput(form.get('endsAt')) }
    void run(() => api(`/change-setup/blackouts${blackout ? `/${blackout.id}` : ''}`, { method: blackout ? 'PUT' : 'POST', body }))
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Name
        <input name="name" required maxLength={120} defaultValue={blackout?.name} placeholder="Year-end close" autoFocus />
      </label>
      <div className="form-row">
        <WindowInputs start={blackout?.startsAt} end={blackout?.endsAt} names={['startsAt', 'endsAt']} labels={['Starts', 'Ends']} required />
      </div>
      <label>
        Why
        <textarea name="reason" rows={2} maxLength={2000} defaultValue={blackout?.reason} />
      </label>
      <Notice error={error} />
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save blackout'}
        </button>
      </div>
    </form>
  )
}
