import { useRef, useState, type FormEvent } from 'react'
import { api, ApiError } from '../api'
import { BrandMark, useBrand, type Organisation } from '../brand'
import { Notice, RecordHeader } from '../Record'
import { Loading } from '../RecordParts'

const MAX_LOGO = 512 * 1024

/** The workspace's logo and name in the header, beside FlowDesk's or instead of it. Admins only. */
export default function Branding() {
  const { org, set } = useBrand()
  const file = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<{ brandName: string; showFlowdesk: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  if (!org) return <Loading />
  const values = draft ?? { brandName: org.brandName ?? '', showFlowdesk: org.showFlowdesk }
  const preview: Organisation = { ...org, brandName: values.brandName.trim() || null, showFlowdesk: values.showFlowdesk }

  async function run(work: () => Promise<Organisation>, done: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      set(await work())
      setDraft(null)
      setNotice(done)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the branding')
    } finally {
      setBusy(false)
    }
  }

  function upload(picked: File | undefined) {
    if (!picked) return
    if (picked.size > MAX_LOGO) {
      setError('That picture is over 512 KB. Export a smaller one.')
      return
    }
    const body = new FormData()
    body.append('logo', picked)
    void run(() => api<Organisation>('/organisation/logo', { method: 'PUT', body }), 'Logo saved.').finally(() => {
      if (file.current) file.current.value = ''
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(() => api<Organisation>('/organisation', { method: 'PATCH', body: { brandName: values.brandName.trim() || null, showFlowdesk: values.showFlowdesk } }), 'Saved.')
  }

  return (
    <section className="narrow">
      <RecordHeader title="Branding" />
      <p className="muted">Put your organisation’s logo and name in the header, for everyone in this workspace.</p>

      <div className="brand-preview" aria-label="Preview of the header">
        <BrandMark org={preview} />
      </div>

      <form className="form" onSubmit={submit}>
        <fieldset className="logo-field">
          <legend>Logo</legend>
          <div className="logo-row">
            {org.logoUrl ? <img src={org.logoUrl} alt="Current logo" className="logo-current" /> : <span className="muted small">No logo yet: your name’s first letter stands in.</span>}
            <label className="button secondary">
              {org.logoUrl ? 'Replace logo' : 'Upload logo'}
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="visually-hidden" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
            </label>
            {org.logoUrl && (
              <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => api<Organisation>('/organisation/logo', { method: 'DELETE' }), 'Logo removed.')}>
                Remove
              </button>
            )}
          </div>
          <span className="muted small">PNG, JPEG or WebP, up to 512 KB. A square or wide logo on a transparent background works best; it shows 28 pixels tall.</span>
        </fieldset>

        <label>
          Name beside the logo
          <input
            maxLength={60}
            value={values.brandName}
            placeholder={org.name}
            onChange={(e) => setDraft({ ...values, brandName: e.target.value })}
          />
          <span className="muted small">Leave empty to use the workspace name.</span>
        </label>

        <label className="check">
          <input type="checkbox" checked={values.showFlowdesk} onChange={(e) => setDraft({ ...values, showFlowdesk: e.target.checked })} />
          Show FlowDesk next to your brand
        </label>
        <p className="muted small">
          {values.showFlowdesk ? 'The header reads “FlowDesk × your brand”.' : 'The header shows your brand alone.'} The sign-in page and emails stay FlowDesk’s.
        </p>

        <Notice error={error} notice={notice} />
        <div className="actions">
          <button type="submit" disabled={busy || !draft}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </section>
  )
}
