import { useEffect, useState, type FormEvent } from 'react'
import { api, type User } from './api'
import { copyText } from './listSort'
import { QrCode } from './QrCode'
import { ErrorLine, Loading, useRun } from './RecordParts'

interface Status {
  /** Whether this server can keep authenticators (it needs SECRETS_KEY). */
  available: boolean
  on: boolean
  required: boolean
  recoveryCodes: number
}

const passwordOf = (form: HTMLFormElement) => String(new FormData(form).get('password'))

/** The codes for when the phone is gone. Shown once, so nothing goes on until they say they have them. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="stack">
      <h2>Keep these recovery codes</h2>
      <p className="muted small">Each signs you in once if you lose your phone. They’re shown only now: put them in your password manager, or print them.</p>
      <ul className="recovery-codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="secondary" onClick={() => void copyText(codes.join('\n')).then(setCopied)}>
          {copied ? 'Copied' : 'Copy codes'}
        </button>
        <button type="button" onClick={onDone}>
          I’ve kept them
        </button>
      </div>
    </div>
  )
}

/** Password, then the app, then a code from it, then the recovery codes. */
function Setup({ onDone, onCancel, cancel }: { onDone: () => void; onCancel: () => void; cancel: string }) {
  const [app, setApp] = useState<{ secret: string; uri: string } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const { busy, error, run } = useRun(() => undefined, 'Could not set it up. Try again.')

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = passwordOf(event.currentTarget)
    void run(async () => setApp(await api('/me/two-step/start', { body: { password } })))
  }
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code'))
    void run(async () => setCodes((await api<{ recoveryCodes: string[] }>('/me/two-step/confirm', { body: { code } })).recoveryCodes))
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!app)
    return (
      <form className="stack two-step" onSubmit={start}>
        <label>
          Your password
          <input name="password" type="password" autoComplete="current-password" required autoFocus />
        </label>
        <ErrorLine>{error}</ErrorLine>
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? 'Checking…' : 'Continue'}
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            {cancel}
          </button>
        </div>
      </form>
    )
  return (
    <form className="stack two-step" onSubmit={confirm}>
      <p>Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
      <QrCode text={app.uri} label="QR code for your authenticator app" />
      <details>
        <summary>Can’t scan it?</summary>
        <p className="small">
          Choose “Enter a setup key” in the app and type <code className="setup-key">{app.secret.match(/.{1,4}/g)!.join(' ')}</code>
        </p>
      </details>
      <label>
        The 6-digit code it shows
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" title="6 digits" required autoFocus />
      </label>
      <ErrorLine>{error}</ErrorLine>
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Turn on'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          {cancel}
        </button>
      </div>
    </form>
  )
}

/** The only thing on screen for someone whose workspace asks for a second step, until they have one. */
export function TwoStepForced({ onDone, onSignOut }: { onDone: (user: User) => void; onSignOut: () => void }) {
  return (
    <div className="card">
      <h1>Set up two-step sign-in</h1>
      <p className="muted">Your workspace asks for a code from your phone when you sign in, as well as your password.</p>
      <Setup onDone={() => void api<User>('/me').then(onDone)} onCancel={onSignOut} cancel="Sign out" />
    </div>
  )
}

/** On the account page: whether it's on, and what can be done about it. */
export function TwoStepSettings() {
  const [status, setStatus] = useState<Status | null>(null)
  const [doing, setDoing] = useState<'setup' | 'codes' | 'off' | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const load = () =>
    api<Status>('/me/two-step')
      .then(setStatus)
      .catch(() => undefined)
  useEffect(() => void load(), [])
  const { busy, error, setError, run } = useRun(() => undefined)
  const finish = () => {
    setDoing(null)
    setCodes(null)
    void load()
  }
  const open = (what: typeof doing) => {
    setError('')
    setDoing(what)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = { password: passwordOf(event.currentTarget) }
    void run(async () => {
      if (doing === 'codes') return setCodes((await api<{ recoveryCodes: string[] }>('/me/two-step/recovery-codes', { body })).recoveryCodes)
      await api('/me/two-step/off', { body })
      finish()
    })
  }

  return (
    <section className="form" aria-labelledby="two-step-title">
      <h2 id="two-step-title">Two-step sign-in</h2>
      {!status ? (
        <Loading />
      ) : codes ? (
        <RecoveryCodes codes={codes} onDone={finish} />
      ) : doing === 'setup' ? (
        <Setup onDone={finish} onCancel={() => setDoing(null)} cancel="Cancel" />
      ) : (
        <>
          <p className="muted small">
            {status.on
              ? `On. You sign in with your password and a code from your authenticator app. ${status.recoveryCodes} recovery ${status.recoveryCodes === 1 ? 'code' : 'codes'} left.${status.required ? ' Your workspace asks for it, so it stays on.' : ''}`
              : status.available
                ? 'Off. Turn it on and a stolen password isn’t enough to sign in as you: it also takes a code from your phone.'
                : 'Not available: whoever runs this server has to set SECRETS_KEY first.'}
          </p>
          {doing && (
            <form className="stack two-step" onSubmit={submit}>
              <label>
                Your password
                <input name="password" type="password" autoComplete="current-password" required autoFocus />
                <span className="hint">{doing === 'codes' ? 'Your old recovery codes stop working.' : 'After this, your password alone signs you in.'}</span>
              </label>
              <ErrorLine>{error}</ErrorLine>
              <div className="actions">
                <button type="submit" disabled={busy}>
                  {doing === 'codes' ? 'Make new codes' : 'Turn off'}
                </button>
                <button type="button" className="secondary" onClick={() => setDoing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {!doing && (
            <div className="actions">
              {!status.on && status.available && (
                <button type="button" onClick={() => open('setup')}>
                  Turn on
                </button>
              )}
              {status.on && (
                <button type="button" className="secondary" onClick={() => open('codes')}>
                  New recovery codes
                </button>
              )}
              {status.on && !status.required && (
                <button type="button" className="secondary" onClick={() => open('off')}>
                  Turn off
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
