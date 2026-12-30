import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from './api'
import { Notice } from './Record'
import { ErrorLine, useRun } from './RecordParts'
import { mailboxState, type SupportMailbox } from './supportMailbox'

/** Workspace page: the mailbox whose emails become tickets. The saved password is never shown. */
export default function MailboxSettings() {
  const [state, setState] = useState<SupportMailbox | null>(null)
  const [security, setSecurity] = useState<'tls' | 'starttls' | 'none'>('tls')
  const [notice, setNotice] = useState('')
  const [check, setCheck] = useState<'verified' | 'none'>('verified')
  const show = (next: SupportMailbox) => {
    setState(next)
    setSecurity(next.mailbox?.security ?? 'tls')
    setCheck(next.mailbox?.senderCheck ?? 'verified')
  }
  const { busy, error, run } = useRun(() => undefined, 'Could not save the mailbox')

  useEffect(() => {
    api<SupportMailbox>('/inbound-mail')
      .then(show)
      .catch(() => setState(null))
  }, [])

  if (!state) return null
  const box = state.mailbox

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    const password = String(form.get('password') ?? '')
    if (check === 'none' && box?.senderCheck !== 'none' && !confirm('Trust the From address of every email? Anyone can write any address there, so anyone who knows this mailbox could raise tickets and reply as someone else.')) return
    setNotice('')
    void run(async () => {
      const next = await api<SupportMailbox>('/inbound-mail', {
        method: 'PUT',
        body: {
          enabled: form.has('enabled'),
          address: text('address'),
          host: text('host'),
          port: Number(form.get('port')),
          security,
          username: text('username'),
          ...(password && { password }),
          folder: text('folder') || 'INBOX',
          unknownSenders: form.get('unknownSenders'),
          senderCheck: check,
          authServer: text('authServer') || (box?.authServer ?? null),
        },
      })
      show(next)
      setNotice(!next.mailbox?.enabled ? 'Saved. The mailbox is switched off.' : next.mailbox.lastError ? 'Saved, but the mailbox can’t be read yet.' : 'Saved, and connected.')
    })
  }

  function remove() {
    if (!window.confirm('Stop reading this mailbox and delete its settings? Tickets already raised stay.')) return
    setNotice('')
    void run(async () => {
      await api('/inbound-mail', { method: 'DELETE' })
      show({ ...state!, mailbox: null })
      setNotice('The mailbox is disconnected.')
    })
  }

  return (
    // A new key fills the form in again after a save, and empties the password.
    <form className="form" onSubmit={submit} key={box ? `${box.address} ${box.lastPollAt}` : 'new'} aria-labelledby="mailbox-title">
      <h2 id="mailbox-title">Tickets by email</h2>
      <p className="muted small">
        Emails to your support address become incidents, and replies to ticket emails become comments. FlowDesk reads the mailbox over IMAP about once a minute. {mailboxState(state)}.{' '}
        <Link to="/support-mailbox">See what came in</Link>
      </p>
      {!state.passwordStorable && <ErrorLine>Whoever runs this server has to set SECRETS_KEY first, so the mailbox’s password can be kept encrypted.</ErrorLine>}
      {box?.lastError && <ErrorLine>{box.lastError}</ErrorLine>}
      <label className="check">
        <input name="enabled" type="checkbox" defaultChecked={box?.enabled ?? true} />
        Read this mailbox
      </label>
      <label>
        Support address
        <input name="address" type="email" required defaultValue={box?.address} placeholder="it@example.com" />
        <span className="hint">Replies to ticket emails go here.</span>
      </label>
      <label>
        IMAP server
        <input name="host" required defaultValue={box?.host} placeholder="imap.example.com" />
      </label>
      <label>
        Encryption
        <select value={security} onChange={(e) => setSecurity(e.target.value as typeof security)}>
          <option value="tls">TLS (port 993)</option>
          <option value="starttls">STARTTLS (port 143)</option>
          <option value="none">None (a server on your own network)</option>
        </select>
      </label>
      <label>
        Port
        <input key={security} name="port" type="number" required min={1} max={65535} defaultValue={box && box.security === security ? box.port : security === 'tls' ? 993 : 143} />
      </label>
      <label>
        User name
        <input name="username" required defaultValue={box?.username} autoComplete="off" />
      </label>
      <label>
        Password
        <input name="password" type="password" required={!box} autoComplete="new-password" />
        <span className="hint">{box ? 'Leave empty to keep the saved one.' : 'Use an app password if the account has one. It’s stored encrypted.'}</span>
      </label>
      <label>
        Folder
        <input name="folder" defaultValue={box?.folder ?? 'INBOX'} />
      </label>
      <label>
        Email from someone without an account
        <select name="unknownSenders" defaultValue={box?.unknownSenders ?? 'ignore'}>
          <option value="ignore">Ignore it</option>
          <option value="create">Give them a requester account and raise the ticket</option>
        </select>
      </label>
      <label>
        Who an email is from
        <select value={check} onChange={(e) => setCheck(e.target.value as typeof check)}>
          <option value="verified">Only when your mail server confirms it</option>
          <option value="none">Trust the From address (a server only your own network can send to)</option>
        </select>
        <span className="hint">
          {check === 'verified' ? 'Anyone can write any address in From. Emails that aren’t confirmed are held for an admin.' : 'Anyone who can send to this mailbox can write as anyone here.'}
        </span>
      </label>
      {check === 'verified' && (
        <label>
          Your mail server’s name for itself
          <input name="authServer" defaultValue={box?.authServer ?? ''} placeholder="mx.google.com" />
          <span className="hint">
            The first word after “Authentication-Results:” in the source of an email it received. For Gmail and Google Workspace it’s mx.google.com. Until you name it, every email is held, with the name it carried.
          </span>
        </label>
      )}
      <Notice error={error} notice={notice} />
      <div className="actions">
        {box && (
          <button type="button" className="secondary" disabled={busy} onClick={remove}>
            Disconnect
          </button>
        )}
        <button type="submit" disabled={busy || !state.passwordStorable}>
          {busy ? 'Connecting…' : box ? 'Save mailbox' : 'Connect mailbox'}
        </button>
      </div>
    </form>
  )
}
